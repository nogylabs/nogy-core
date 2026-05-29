import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { loadAvatarMetaByUserIds, nullableUserLite } from '../../identity/user-avatar-enrichment.service.js';

import { getMyWorkQuickFilterCounts } from '../services/my-work-quick-filter-counts.service.js';

const router = Router();

const activitySelect = {
  key: true,
  summary: true,
  updatedAt: true,
  completedAt: true,
  workspaceId: true,
  reporterId: true,
  workspace: { select: { id: true, name: true } },
  currentStatus: { select: { key: true, name: true, category: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
} as const;

/**
 * GET /api/my-work/activities
 * Activities for My Work panels: assigned to me OR reported by me.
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
      where: {
        OR: [{ assigneeId: userId }, { reporterId: userId }],
      },
      take: limit,
      orderBy: { updatedAt: 'desc' },
      select: activitySelect,
    });

    const userIds = new Set<string>();
    for (const a of rows) {
      if (a.assignee?.id) userIds.add(a.assignee.id);
      if (a.reporter?.id) userIds.add(a.reporter.id);
    }
    const avatarMap = await loadAvatarMetaByUserIds([...userIds]);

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
        reporterId: a.reporterId,
        reporter: a.reporter ? nullableUserLite(a.reporter, avatarMap) : null,
        updatedAtIso: a.updatedAt.toISOString(),
        completedAtIso: a.completedAt ? a.completedAt.toISOString() : null,
      })),
    );
  } catch (error) {
    console.error('My Work activities error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/**
 * GET /api/my-work/quick-filter-counts
 * Live KPI counts for My Work quick filter buttons (NG-602 Ph3).
 */
router.get('/quick-filter-counts', authenticateToken, async (req: any, res) => {
  try {
    const userId: string = req.user.userId;
    const globalRole: string | undefined = req.user.globalRole;
    const counts = await getMyWorkQuickFilterCounts(userId, globalRole);
    res.json(counts);
  } catch (error) {
    console.error('My Work quick filter counts error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
