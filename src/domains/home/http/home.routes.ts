import { activityDetailPath, workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { loadAvatarMetaByUserIds, nullableUserLite } from '../../identity/user-avatar-enrichment.service.js';

const router = Router();

function parseIsoDate(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return d;
}

/** Active account = verified (not pending invite) and lifecycle ACTIVE (NG-708). */
const ACTIVE_USER_WHERE = {
  emailVerified: true,
  lifecycleStatus: 'ACTIVE' as const,
} as const;

/** Users created in [start, end] or pending users activated (verified) during the window. */
function usersCreatedOrActivatedInWindow(start: Date, end: Date, endInclusive: boolean) {
  const endBound = endInclusive ? { lte: end } : { lt: end };
  return {
    OR: [
      { createdAt: { gte: start, ...endBound } },
      {
        emailVerified: true,
        createdAt: { lt: start },
        updatedAt: { gte: start, ...endBound },
      },
    ],
  };
}

/**
 * GET /api/home/summary
 * Authenticated aggregate payload for the /home dashboard.
 *
 * Query:
 * - completedWeekStart: ISO string (inclusive), browser-local week start recommended
 * - completedWeekEnd: ISO string (exclusive), browser-local week end recommended
 * - rollCurStart: ISO start of current rolling window (e.g. now - 30d)
 * - rollCurEnd: ISO end of current rolling window (typically now)
 * - rollPrevStart: ISO start of previous rolling window (same length as current)
 */
router.get('/summary', authenticateToken, async (req: any, res) => {
  try {
    const userId: string = req.user.userId;
    const globalRole: string | undefined = req.user.globalRole;
    const discoverableIds = await listDiscoverableWorkspaceIds(userId, globalRole);
    /** Empty `in: []` yields zero rows for counts; avoid invalid SQL on `groupBy` by branching below. */
    const activityWorkspaceScope = { workspaceId: { in: discoverableIds } };

    const completedWeekStart = parseIsoDate(
      typeof req.query.completedWeekStart === 'string' ? req.query.completedWeekStart : undefined,
    );
    const completedWeekEnd = parseIsoDate(
      typeof req.query.completedWeekEnd === 'string' ? req.query.completedWeekEnd : undefined,
    );

    const rollCurStart = parseIsoDate(
      typeof req.query.rollCurStart === 'string' ? req.query.rollCurStart : undefined,
    );
    const rollCurEnd = parseIsoDate(
      typeof req.query.rollCurEnd === 'string' ? req.query.rollCurEnd : undefined,
    );
    const rollPrevStart = parseIsoDate(
      typeof req.query.rollPrevStart === 'string' ? req.query.rollPrevStart : undefined,
    );

    const workspaces =
      discoverableIds.length > 0
        ? await prisma.workspace.findMany({
            where: { id: { in: discoverableIds } },
            select: {
              id: true,
              name: true,
              slug: true,
              type: true,
              createdAt: true,
              _count: {
                select: {
                  activities: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          })
        : [];

    const workspaceIds = workspaces.map((w) => w.id);

    let completedPrevWeek = 0;
    if (completedWeekStart && completedWeekEnd) {
      const weekMs = completedWeekEnd.getTime() - completedWeekStart.getTime();
      if (weekMs > 0) {
        const prevWeekEnd = completedWeekStart;
        const prevWeekStart = new Date(completedWeekStart.getTime() - weekMs);
        completedPrevWeek = await prisma.activity.count({
          where: {
            ...activityWorkspaceScope,
            completedAt: {
              gte: prevWeekStart,
              lt: prevWeekEnd,
            },
          },
        });
      }
    }

    const [totalActivities, activeActivities, completedThisWeek] = await Promise.all([
      prisma.activity.count({ where: activityWorkspaceScope }),
      prisma.activity.count({ where: { ...activityWorkspaceScope, completedAt: null } }),
      completedWeekStart && completedWeekEnd
        ? prisma.activity.count({
            where: {
              ...activityWorkspaceScope,
              completedAt: {
                gte: completedWeekStart,
                lt: completedWeekEnd,
              },
            },
          })
        : Promise.resolve(0),
    ]);

    let activitiesCreatedCur = 0;
    let activitiesCreatedPrev = 0;
    let workspacesCreatedCur = 0;
    let workspacesCreatedPrev = 0;
    let usersCreatedOrActivatedCur = 0;
    let usersCreatedOrActivatedPrev = 0;

    const activeUsersCount = await prisma.user.count({ where: ACTIVE_USER_WHERE });

    if (rollCurStart && rollCurEnd && rollPrevStart && rollCurEnd.getTime() > rollCurStart.getTime()) {
      const [aCur, aPrev, wCur, wPrev, uCur, uPrev] = await Promise.all([
        prisma.activity.count({
          where: {
            ...activityWorkspaceScope,
            createdAt: {
              gte: rollCurStart,
              lte: rollCurEnd,
            },
          },
        }),
        prisma.activity.count({
          where: {
            ...activityWorkspaceScope,
            createdAt: {
              gte: rollPrevStart,
              lt: rollCurStart,
            },
          },
        }),
        discoverableIds.length
          ? prisma.workspace.count({
              where: {
                id: { in: discoverableIds },
                createdAt: {
                  gte: rollCurStart,
                  lte: rollCurEnd,
                },
              },
            })
          : Promise.resolve(0),
        discoverableIds.length
          ? prisma.workspace.count({
              where: {
                id: { in: discoverableIds },
                createdAt: {
                  gte: rollPrevStart,
                  lt: rollCurStart,
                },
              },
            })
          : Promise.resolve(0),
        prisma.user.count({
          where: usersCreatedOrActivatedInWindow(rollCurStart, rollCurEnd, true),
        }),
        prisma.user.count({
          where: usersCreatedOrActivatedInWindow(rollPrevStart, rollCurStart, false),
        }),
      ]);
      activitiesCreatedCur = aCur;
      activitiesCreatedPrev = aPrev;
      workspacesCreatedCur = wCur;
      workspacesCreatedPrev = wPrev;
      usersCreatedOrActivatedCur = uCur;
      usersCreatedOrActivatedPrev = uPrev;
    }

    const footerTotalActivitiesPercent = percentChangeRounded(activitiesCreatedCur, activitiesCreatedPrev);
    const footerWorkspacesDelta = workspacesCreatedCur - workspacesCreatedPrev;
    const footerActiveUsersDelta = usersCreatedOrActivatedCur - usersCreatedOrActivatedPrev;
    const footerCompletedWeekPercent = percentChangeRounded(completedThisWeek, completedPrevWeek);

    const activeCounts =
      workspaceIds.length === 0
        ? []
        : await prisma.activity.groupBy({
            by: ['workspaceId'],
            where: {
              workspaceId: { in: workspaceIds },
              completedAt: null,
            },
            _count: { _all: true },
          });

    const activeByWorkspace = new Map<string, number>(
      activeCounts.map((r) => [r.workspaceId, r._count._all]),
    );

    const touchGroups =
      workspaceIds.length === 0
        ? []
        : await prisma.activity.groupBy({
            by: ['workspaceId'],
            where: {
              workspaceId: { in: workspaceIds },
              OR: [{ reporterId: userId }, { assigneeId: userId }, { creatorId: userId }],
            },
            _max: { updatedAt: true },
          });

    const sortedTouch = [...touchGroups].sort((a, b) => {
      const at = a._max.updatedAt?.getTime() || 0;
      const bt = b._max.updatedAt?.getTime() || 0;
      return bt - at;
    });

    const topWorkspaceIds = sortedTouch.slice(0, 3).map((g) => g.workspaceId);

    const recentActivities = await prisma.activity.findMany({
      where: { workspaceId: { in: workspaceIds } },
      take: 3,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        workspaceId: true,
        completedAt: true,
        workspace: { select: { id: true, name: true, slug: true } },
        currentStatus: { select: { name: true, color: true, category: true } },
        assignee: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    const workspacesPayload = workspaces.map((w) => {
      const total = w._count.activities;
      const active = activeByWorkspace.get(w.id) || 0;
      return {
        id: w.id,
        name: w.name,
        canonicalPath: workspaceScreenPath(w.slug),
        slug: w.slug,
        type: w.type,
        createdAt: w.createdAt,
        activitiesCount: total,
        activeCount: active,
      };
    });

    const byId = new Map(workspacesPayload.map((w) => [w.id, w]));
    let topWorkspaces = topWorkspaceIds.map((id) => byId.get(id)).filter(Boolean) as Array<
      (typeof workspacesPayload)[number]
    >;

    if (topWorkspaces.length === 0) {
      topWorkspaces = [...workspacesPayload]
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 3);
    }

    const assigneeIdsForAvatar = [
      ...new Set(recentActivities.map((a) => a.assignee?.id).filter((x): x is string => Boolean(x))),
    ];
    const homeAvatarMap = await loadAvatarMetaByUserIds(assigneeIdsForAvatar);

    res.json({
      workspaceCount: workspaces.length,
      totalActivities,
      activeActivities,
      activeUsers: activeUsersCount,
      /** @deprecated Use activeUsers — kept for one release of backward compatibility. */
      teamMembers: activeUsersCount,
      completedThisWeek,
      statFooters: {
        totalActivitiesPercent: footerTotalActivitiesPercent,
        workspacesDelta: footerWorkspacesDelta,
        activeUsersDelta: footerActiveUsersDelta,
        /** @deprecated Use activeUsersDelta */
        teamDelta: footerActiveUsersDelta,
        completedWeekPercent: footerCompletedWeekPercent,
      },
      topWorkspaces,
      recentActivities: recentActivities.map((a) => ({
        canonicalPath: activityDetailPath(a.workspace.slug, a.key),
        activityId: a.id,
        activityKey: a.key,
        title: a.summary,
        workspaceId: a.workspaceId,
        workspaceName: a.workspace.name,
        statusName: a.currentStatus.name,
        statusColor: a.currentStatus.color,
        statusCategory: a.currentStatus.category,
        assignee: a.assignee
          ? nullableUserLite(
              { id: a.assignee.id, email: a.assignee.email, fullName: a.assignee.fullName },
              homeAvatarMap,
            )
          : null,
        updatedAtIso: a.updatedAt.toISOString(),
        completedAtIso: a.completedAt ? a.completedAt.toISOString() : null,
      })),
    });
  } catch (error) {
    console.error('Home summary error:', error);
    res.status(500).json({ error: 'Failed to load home summary' });
  }
});

function percentChangeRounded(current: number, previous: number): number {
  if (previous <= 0) {
    if (current <= 0) return 0;
    return 100;
  }
  return Math.round(((current - previous) / previous) * 100);
}

export default router;
