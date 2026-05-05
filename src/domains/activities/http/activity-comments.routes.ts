import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import {
  createActivityComment,
  listActivityComments,
  softDeleteActivityComment,
  updateActivityCommentBody,
} from '../comments/index.js';

const router = Router();

const normalizeBody = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const assertActivityExists = async (activityId: string) => {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true },
  });
  return activity;
};

router.get('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  try {
    const { activityId } = req.params;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 5;

    const activity = await assertActivityExists(activityId);
    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const page = await listActivityComments({
      activityId,
      cursor,
      limit: Number.isFinite(limit) ? limit : 5,
    });

    return res.json(page);
  } catch (error: any) {
    console.error('List activity comments error:', error);
    return res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

router.post('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  try {
    const { activityId } = req.params;
    const body = normalizeBody(req.body?.body);

    if (!body) {
      return res.status(400).json({ error: 'Comment body is required' });
    }

    const activity = await assertActivityExists(activityId);
    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const created = await createActivityComment({
      activityId,
      authorId: (req as any).user.userId,
      body,
    });

    return res.status(201).json(created);
  } catch (error: any) {
    console.error('Create activity comment error:', error);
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

    const existing = await prisma.activityComment.findUnique({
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

    if (existing.authorId !== (req as any).user.userId) {
      return res.status(403).json({ error: 'Only the author can edit this comment' });
    }

    const updated = await updateActivityCommentBody({ id, body });
    return res.json(updated);
  } catch (error: any) {
    console.error('Update activity comment error:', error);
    return res.status(500).json({ error: 'Failed to update comment' });
  }
});

router.delete('/comments/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.activityComment.findUnique({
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

    if (existing.authorId !== (req as any).user.userId) {
      return res.status(403).json({ error: 'Only the author can delete this comment' });
    }

    await softDeleteActivityComment(id);
    return res.status(204).send();
  } catch (error: any) {
    console.error('Delete activity comment error:', error);
    return res.status(500).json({ error: 'Failed to delete comment' });
  }
});

export default router;
