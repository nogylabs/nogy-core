import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertWikiView } from '../wiki-authz.js';
import { getWorkspaceIdForPage } from '../services/wiki-page.service.js';
import {
  createWikiPageComment,
  listWikiPageComments,
  softDeleteWikiPageComment,
  updateWikiPageCommentBody,
} from '../comments/index.js';

const router = Router();

const normalizeBody = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

router.get('/pages/:pageId/comments', authenticateToken, async (req, res) => {
  try {
    const { pageId } = req.params;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 5;
    const a = actor(req);

    const workspaceId = await getWorkspaceIdForPage(pageId);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Wiki page not found' });
    }

    await assertWikiView(a, workspaceId);

    const page = await listWikiPageComments({
      wikiPageId: pageId,
      cursor,
      limit: Number.isFinite(limit) ? limit : 5,
    });

    return res.json(page);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('List wiki page comments error:', error);
    return res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

router.post('/pages/:pageId/comments', authenticateToken, async (req, res) => {
  try {
    const { pageId } = req.params;
    const body = normalizeBody(req.body?.body);
    const a = actor(req);

    if (!body) {
      return res.status(400).json({ error: 'Comment body is required' });
    }

    const workspaceId = await getWorkspaceIdForPage(pageId);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Wiki page not found' });
    }

    await assertWikiView(a, workspaceId);
    if (!(await can(a.userId, a.globalRole, workspaceId, 'COMMENT_WIKI'))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const created = await createWikiPageComment({
      wikiPageId: pageId,
      authorId: a.userId,
      body,
    });

    return res.status(201).json(created);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Create wiki page comment error:', error);
    return res.status(500).json({ error: 'Failed to create comment' });
  }
});

router.patch('/comments/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const body = normalizeBody(req.body?.body);

    if (!body) {
      return res.status(400).json({ error: 'Comment body is required' });
    }

    const existing = await prisma.wikiPageComment.findUnique({
      where: { id },
      select: {
        id: true,
        authorId: true,
        deletedAt: true,
      },
    });

    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    if (existing.authorId !== actor(req).userId) {
      return res.status(403).json({ error: 'Only the author can edit this comment' });
    }

    const updated = await updateWikiPageCommentBody({ id, body });
    return res.json(updated);
  } catch (error: any) {
    console.error('Update wiki page comment error:', error);
    return res.status(500).json({ error: 'Failed to update comment' });
  }
});

router.delete('/comments/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.wikiPageComment.findUnique({
      where: { id },
      select: {
        id: true,
        authorId: true,
        deletedAt: true,
      },
    });

    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    if (existing.authorId !== actor(req).userId) {
      return res.status(403).json({ error: 'Only the author can delete this comment' });
    }

    await softDeleteWikiPageComment(id);
    return res.status(204).send();
  } catch (error: any) {
    console.error('Delete wiki page comment error:', error);
    return res.status(500).json({ error: 'Failed to delete comment' });
  }
});

export default router;
