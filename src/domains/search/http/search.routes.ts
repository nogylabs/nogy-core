import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { activityRowSelect } from '../shared/activity-row-select.js';
import { cursorWhere, decodeCursor, encodeCursor } from '../shared/cursor.js';
import { buildActivitySearchOrderBy, buildActivitySearchWhere } from '../shared/build-where.js';
import { clampPageSize, parseCsv, parseDuePreset, parseOpenOnly, parseSort, parseStatusCategories } from '../shared/query-params.js';
import { resolveAssigneeReporterFiltersFromRequest } from '../shared/resolve-viewer-user-filter-ids.js';
import { activitiesToCsv, normalizeExportIds } from '../shared/export-csv.js';
import { fetchSearchOptionsUsersForWorkspaces } from '../shared/search-options-users.js';
import {
  collectReporterAssigneeIds,
  enrichActivityListRows,
  loadAvatarMetaByUserIds,
} from '../../identity/user-avatar-enrichment.service.js';

const router = Router();

// NG-089: search workspace scope matches `listDiscoverableWorkspaceIds` (same as lists / home / query).

// GET /api/search/options
router.get('/options', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const scopeIds = parseCsv(req.query.workspaceIds);
    const allowed = new Set(discoverable);
    const workspaceScope =
      scopeIds.length > 0 ? scopeIds.filter((id) => allowed.has(id)) : discoverable;

    const [workspaces, users, statuses, allTypes] = await Promise.all([
      workspaceScope.length
        ? prisma.workspace.findMany({
            where: { id: { in: workspaceScope } },
            select: { id: true, slug: true, name: true, type: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
      workspaceScope.length ? fetchSearchOptionsUsersForWorkspaces(workspaceScope) : Promise.resolve([]),
      prisma.activityStatus.findMany({
        select: { key: true, name: true, category: true, color: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.activityType.findMany({
        select: { key: true, name: true, icon: true, color: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    const typePriority = ['STORY', 'BUG', 'SUB_TASK', 'FEATURE', 'INITIATIVE', 'EPIC', 'THEME'];
    const statusPriority = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'WAITING', 'DONE'];

    const typesSorted = [...allTypes].sort((a, b) => {
      const ai = typePriority.indexOf(a.key);
      const bi = typePriority.indexOf(b.key);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      return a.name.localeCompare(b.name);
    });

    const statusesSorted = [...statuses].sort((a, b) => {
      const ai = statusPriority.indexOf(a.key);
      const bi = statusPriority.indexOf(b.key);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      return a.name.localeCompare(b.name);
    });

    return res.json({
      workspaces,
      users,
      types: typesSorted.slice(0, 20),
      statuses: statusesSorted.slice(0, 20),
      meta: {
        visibility: {
          kind: 'discoverable-workspaces',
          note: 'NG-089: same predicate as workspace lists / activity query / home (OPEN + membership + owner; ARCHIVED excluded)',
        },
        users: { bounded: true, take: 250, policy: 'NG-095-B2: MEMBER|MANAGER+Owner+ADMIN|SYSTEM_ADMIN, tier sort' },
        typesSource: { kind: 'catalogue' },
      },
    });
  } catch (error) {
    console.error('Search options error:', error);
    return res.status(500).json({ error: 'Failed to load search options' });
  }
});

// GET /api/search
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const pageSize = clampPageSize(req.query.pageSize, 50);
    const { sortBy, sortOrder } = parseSort(req.query.sort);
    const cursor = decodeCursor(req.query.cursor);

    const filterWorkspaceIds = parseCsv(req.query.workspaceIds);
    const statusKeys = parseCsv(req.query.statusKeys);
    const statusCategories = parseStatusCategories(req.query.statusCategories);
    const typeKeys = parseCsv(req.query.typeKeys);
    const duePreset = parseDuePreset(req.query.duePreset);
    const openOnly = parseOpenOnly(req.query.openOnly);
    const { assigneeIds, reporterIds } = resolveAssigneeReporterFiltersFromRequest(req, userId);

    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const allowed = new Set(discoverable);
    const effectiveWorkspaceIds =
      filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;

    if (effectiveWorkspaceIds.length === 0) {
      return res.json({
        items: [],
        nextCursor: null,
        pageSize,
        totalCount: 0,
      });
    }

    const instanceSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { defaultTimezone: true },
    });
    const instanceTimezone = instanceSettings?.defaultTimezone || 'UTC';

    const whereBase = buildActivitySearchWhere({
      effectiveWorkspaceIds,
      q,
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
      statusCategories,
      duePreset,
      openOnly,
      instanceTimezone,
    });

    const where: any = { ...whereBase };
    const cursorClause = cursor ? cursorWhere(sortBy, sortOrder, cursor) : null;
    if (cursorClause) where.AND = [...(where.AND || []), cursorClause];

    const orderBy = buildActivitySearchOrderBy(sortBy, sortOrder);

    const [rows, totalCount] = await Promise.all([
      prisma.activity.findMany({
        where,
        select: activityRowSelect as any,
        orderBy,
        take: pageSize + 1,
      }) as any,
      prisma.activity.count({ where: whereBase }),
    ]);

    const hasMore = rows.length > pageSize;
    const items = hasMore ? rows.slice(0, pageSize) : rows;
    const last = items[items.length - 1];
    const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(items));
    const enrichedItems = enrichActivityListRows(items, avatarMap);

    const nextCursor =
      hasMore && last
        ? encodeCursor({
            sortBy,
            value:
              sortBy === 'updatedAt'
                ? last.updatedAt.toISOString()
                : sortBy === 'workspace'
                  ? last.workspace?.slug || ''
                  : sortBy === 'type'
                    ? last.activityType?.name || ''
                    : sortBy === 'status'
                      ? last.currentStatus?.name || ''
                      : sortBy === 'assignee'
                        ? last.assignee?.email || ''
                        : sortBy === 'reporter'
                          ? last.reporter?.email || ''
                          : sortBy === 'key'
                            ? last.key
                            : sortBy === 'summary'
                            ? last.summary
                            : sortBy === 'dueDate'
                              ? last.dueDate?.toISOString() || ''
                              : sortBy === 'startDate'
                                ? last.startDate?.toISOString() || ''
                                : sortBy === 'completedAt'
                                  ? last.completedAt?.toISOString() || ''
                                  : last.updatedAt.toISOString(),
            id: last.id,
          })
        : null;

    return res.json({
      items: enrichedItems.map((a: any) => ({
        ...a,
        updatedAt: a.updatedAt.toISOString(),
        startDate: a.startDate ? a.startDate.toISOString() : null,
        dueDate: a.dueDate ? a.dueDate.toISOString() : null,
        completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      })),
      nextCursor,
      pageSize,
      totalCount,
    });
  } catch (error) {
    console.error('Search query error:', error);
    return res.status(500).json({ error: 'Failed to search activities' });
  }
});

// NG-095: POST /api/search/export — selection-only CSV (`{ "ids": string[] }` activity UUIDs).
// GET /api/search/export removed (avoid unbounded exports + URL length limits).
router.post('/export', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const uniqueIds = normalizeExportIds(req.body);
    if (!uniqueIds) {
      return res.status(400).json({ error: 'Request body must include a non-empty "ids" array of activity UUIDs' });
    }

    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const allowed = new Set(discoverable);

    const rows = await prisma.activity.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        workspaceId: true,
        key: true,
        summary: true,
        updatedAt: true,
        workspace: { select: { slug: true, name: true } },
        activityType: { select: { name: true } },
        currentStatus: { select: { name: true } },
        reporter: { select: { email: true, fullName: true } },
        assignee: { select: { email: true, fullName: true } },
      },
    });

    if (rows.length !== uniqueIds.length) {
      return res.status(400).json({ error: 'One or more activity ids were not found' });
    }

    for (const r of rows) {
      if (!allowed.has(r.workspaceId)) {
        return res.status(403).json({ error: 'One or more activities are not in an accessible workspace' });
      }
      try {
        await assertWorkspaceReadable(userId, globalRole, r.workspaceId);
      } catch {
        return res.status(403).json({ error: 'One or more activities are not accessible for export' });
      }
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = uniqueIds.map((id) => byId.get(id)).filter(Boolean) as typeof rows;

    const csv = activitiesToCsv(ordered, true);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
    return res.send(csv);
  } catch (error) {
    console.error('Search export error:', error);
    return res.status(500).json({ error: 'Failed to export search results' });
  }
});

export default router;

