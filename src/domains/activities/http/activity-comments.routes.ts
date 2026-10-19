import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { emitActivityCommented } from '../../notifications/activity-notification-emitters.js';
import { touchActivityRecency } from '../services/activity-recency.service.js';
import {
  createActivityComment,
  listActivityComments,
  softDeleteActivityComment,
  updateActivityCommentBody,
} from '../comments/index.js';

const router = Router();

const normalizeBody = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const loadActivityWorkspace = async (activityId: string) => {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true },
  });
  return activity;
};

router.get('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  try {
    const { activityId } = req.params;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 5;
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;

    const activity = await loadActivityWorkspace(activityId);
    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    if (!(await can(userId, globalRole, activity.workspaceId, 'VIEW_ACTIVITIES'))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const page = await listActivityComments({
      activityId,
      cursor,
      limit: Number.isFinite(limit) ? limit : 5,
    });

    return res.json(page);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('List activity comments error:', error);
    return res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

router.post('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  try {
    const { activityId } = req.params;
    const body = normalizeBody(req.body?.body);
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;

    if (!body) {
      return res.status(400).json({ error: 'Comment body is required' });
    }

    const activity = await loadActivityWorkspace(activityId);
    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    if (!(await can(userId, globalRole, activity.workspaceId, 'COMMENT'))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const created = await createActivityComment({
      activityId,
      authorId: (req as any).user.userId,
      body,
    });

    const snap = await prisma.activity.findUnique({
      where: { id: activityId },
      select: {
        id: true,
        workspaceId: true,
        key: true,
        summary: true,
        reporterId: true,
        assigneeId: true,
      },
    });
    const preview = body.length > 280 ? `${body.slice(0, 277)}…` : body;
    await prisma.$transaction(async (tx) => {
      await touchActivityRecency(tx, activityId, 'COMMENTED');
      if (snap) {
        await emitActivityCommented(tx, {
          activityId: snap.id,
          workspaceId: snap.workspaceId,
          key: snap.key,
          summary: snap.summary,
          reporterId: snap.reporterId,
          assigneeId: snap.assigneeId,
          actorUserId: userId,
          commentPreview: preview,
        });
      }
    });

    return res.status(201).json(created);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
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
