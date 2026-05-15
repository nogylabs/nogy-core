import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { loadAvatarMetaByUserIds, nullableUserLite } from '../../identity/user-avatar-enrichment.service.js';

const router = Router();

/**
 * GET /api/my-work/activities
 * Assigned-to-me activities across all workspaces for My Work panels.
 *
 * Query:
 * - limit: number (default 50, max 200)
 */
router.get('/activities', authenticateToken, async (req: any, res) => {
  try {
    const userId: string = req.user.userId;
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const limit = Math.min(200, Math.max(1, rawLimit || 50));

    const rows = await prisma.activity.findMany({
      where: { assigneeId: userId },
      take: limit,
      orderBy: { updatedAt: 'desc' },
      select: {
        key: true,
        summary: true,
        updatedAt: true,
        completedAt: true,
        workspaceId: true,
        workspace: { select: { id: true, name: true } },
        currentStatus: { select: { key: true, name: true, category: true } },
        assignee: { select: { id: true, email: true, fullName: true } },
      },
    });

    const assigneeIds = rows.map((a) => a.assignee?.id).filter((x): x is string => Boolean(x));
    const avatarMap = await loadAvatarMetaByUserIds(assigneeIds);

    res.json(
      rows.map((a) => ({
        activityKey: a.key,
        title: a.summary,
        workspaceId: a.workspaceId,
        workspaceName: a.workspace.name,
        statusKey: a.currentStatus.key,
        statusName: a.currentStatus.name,
        statusCategory: a.currentStatus.category,
        assignee: a.assignee ? nullableUserLite(a.assignee, avatarMap) : null,
        updatedAtIso: a.updatedAt.toISOString(),
        completedAtIso: a.completedAt ? a.completedAt.toISOString() : null,
      })),
    );
  } catch (error) {
    console.error('My Work activities error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;

