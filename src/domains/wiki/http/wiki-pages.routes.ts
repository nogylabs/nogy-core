import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertWikiEdit,
  assertWikiManage,
  assertWikiView,
  canWikiManage,
} from '../wiki-authz.js';
import {
  createWikiPage,
  duplicateWikiPage,
  ensureWikiHomePage,
  getWikiPageById,
  getWikiTreeForWorkspace,
  getWorkspaceIdForPage,
  reorderWikiPages,
  softDeleteWikiPageSubtree,
  updateWikiPage,
  WikiTreeCycleError,
  WikiValidationError,
  WikiVersionConflictError,
} from '../services/wiki-page.service.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  emitPlatformWikipageCreated,
  emitPlatformWikipageUpdated,
  emitPlatformWikipageViewed,
} from '../../../platform/events/platform-product-event-emitters.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function handleError(res: any, error: unknown) {
  if (error instanceof WorkspaceAuthzError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  if (error instanceof WikiVersionConflictError) {
    return res.status(409).json({ error: error.message, code: 'VERSION_CONFLICT' });
  }
  if (error instanceof WikiTreeCycleError) {
    return res.status(400).json({ error: error.message });
  }
  if (error instanceof WikiValidationError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error('wiki route error:', error);
  return res.status(500).json({ error: 'Wiki request failed' });
}

router.get('/tree/:workspaceId', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.params.workspaceId;
    const a = actor(req);
    await assertWikiView(a, workspaceId);
    await ensureWikiHomePage(workspaceId, a.userId);
    const tree = await getWikiTreeForWorkspace(workspaceId);
    return res.json({ tree });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/duplicate', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const page = await duplicateWikiPage({ pageId: req.params.id, userId: a.userId });
    return res.status(201).json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.patch('/pages/reorder', authenticateToken, async (req, res) => {
  try {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }
    await assertWikiManage(actor(req), workspaceId);
    await reorderWikiPages({
      workspaceId,
      items: items.map((item: any) => ({
        id: String(item.id),
        sortOrder: Number(item.sortOrder),
        parentPageId: item.parentPageId === undefined ? undefined : item.parentPageId,
      })),
    });
    return res.json({ ok: true });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages', authenticateToken, async (req, res) => {
  try {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const page = await createWikiPage({
      workspaceId,
      userId: a.userId,
      parentPageId: req.body?.parentPageId ?? null,
      title: typeof req.body?.title === 'string' ? req.body.title : '',
      contentMarkdown: typeof req.body?.contentMarkdown === 'string' ? req.body.contentMarkdown : '',
    });
    await prisma.$transaction((tx) =>
      emitPlatformWikipageCreated(tx, {
        pageId: page.id,
        workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.status(201).json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const page = await getWikiPageById(req.params.id);
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    await assertWikiView(actor(req), page.workspaceId);
    const a = actor(req);
    await prisma.$transaction((tx) =>
      emitPlatformWikipageViewed(tx, {
        pageId: page.id,
        workspaceId: page.workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.put('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const lastKnownVersionNumber = Number(req.body?.lastKnownVersionNumber);
    if (!Number.isInteger(lastKnownVersionNumber)) {
      return res.status(400).json({ error: 'lastKnownVersionNumber is required' });
    }
    const allowReparent = await canWikiManage(a, workspaceId);
    const page = await updateWikiPage({
      pageId: req.params.id,
      userId: a.userId,
      lastKnownVersionNumber,
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      contentMarkdown:
        typeof req.body?.contentMarkdown === 'string' ? req.body.contentMarkdown : undefined,
      parentPageId: req.body?.parentPageId !== undefined ? req.body.parentPageId : undefined,
      allowReparent,
    });
    await prisma.$transaction((tx) =>
      emitPlatformWikipageUpdated(tx, {
        pageId: page.id,
        workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.delete('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    await assertWikiManage(actor(req), workspaceId);
    await softDeleteWikiPageSubtree(req.params.id);
    return res.json({ ok: true });
  } catch (error) {
    return handleError(res, error);
  }
});

export default router;
