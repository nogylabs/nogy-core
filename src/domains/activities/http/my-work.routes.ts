import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { loadAvatarMetaByUserIds, nullableUserLite } from '../../identity/user-avatar-enrichment.service.js';

import { getMyWorkQuickFilterCounts } from '../services/my-work-quick-filter-counts.service.js';
import {
  isMyWorkColumnKey,
  queryMyWorkColumn,
} from '../services/my-work-column-query.service.js';

const router = Router();

const activitySelect = {
  id: true,
  key: true,
  summary: true,
  updatedAt: true,
  completedAt: true,
  workspaceId: true,
  reporterId: true,
  workspace: { select: { id: true, name: true, slug: true } },
  currentStatus: { select: { key: true, name: true, category: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
} as const;

/**
 * GET /api/my-work/activities
 * Activities for My Work panels: assigned to me OR reported by me.
 * Q757.P1a=A — scoped to discoverable workspaces (parity with quick-filter counts / columns).
 * Response shape unchanged for mobile compatibility.
 *
 * Query:
 * - limit: number (default 50, max 200)
 */
router.get('/activities', authenticateToken, async (req: any, res) => {
  try {
    const userId: string = req.user.userId;
    const globalRole: string | undefined = req.user.globalRole;
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const limit = Math.min(200, Math.max(1, rawLimit || 50));

    const workspaceIds = await listDiscoverableWorkspaceIds(userId, globalRole);
    if (workspaceIds.length === 0) {
      return res.json([]);
    }

    const rows = await prisma.activity.findMany({
      where: {
        workspaceId: { in: workspaceIds },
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
        canonicalPath: activityDetailPath(a.workspace.slug, a.key),
        activityId: a.id,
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

/**
 * GET /api/my-work/columns/:columnKey
 * NG-757-P1 / NGF-098 — per-column personal Kanban page (cursor pagination).
 *
 * Query:
 * - cursor: opaque
 * - limit: default 20 (10 for recentlyCompleted), max 50
 * - workspaceId: optional single-workspace scope
 * - duePreset: today | overdue
 * - blockedOnly: true
 * - priorityKeys: comma-separated
 */
router.get('/columns/:columnKey', authenticateToken, async (req: any, res) => {
  try {
    const columnKey = String(req.params.columnKey || '');
    if (!isMyWorkColumnKey(columnKey)) {
      return res.status(400).json({
        success: false,
        message: 'Unknown columnKey',
        allowed: [
          'needsAttention',
          'readyToStart',
          'activeWork',
          'waiting',
          'recentlyCompleted',
        ],
      });
    }

    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const duePreset =
      req.query.duePreset === 'today' || req.query.duePreset === 'overdue'
        ? (req.query.duePreset as 'today' | 'overdue')
        : null;
    const blockedOnly =
      req.query.blockedOnly === 'true' || req.query.blockedOnly === '1' || req.query.blockedOnly === true;
    const priorityKeys =
      typeof req.query.priorityKeys === 'string' && req.query.priorityKeys.trim()
        ? req.query.priorityKeys.split(',').map((s: string) => s.trim()).filter(Boolean)
        : undefined;
    const workspaceId =
      typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
        ? req.query.workspaceId.trim()
        : null;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;

    const page = await queryMyWorkColumn({
      userId: req.user.userId,
      globalRole: req.user.globalRole,
      columnKey,
      cursor,
      limit: rawLimit,
      workspaceId,
      duePreset,
      blockedOnly: Boolean(blockedOnly),
      priorityKeys,
    });

    return res.json(page);
  } catch (error: any) {
    if (error?.code === 'UNKNOWN_COLUMN') {
      return res.status(400).json({ success: false, message: 'Unknown columnKey' });
    }
    console.error('My Work column query error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
