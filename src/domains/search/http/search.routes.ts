import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { activityRowSelect } from '../shared/activity-row-select.js';
import { cursorWhere, decodeCursor, encodeCursor } from '../shared/cursor.js';
import { buildActivitySearchOrderBy, buildActivitySearchWhere } from '../shared/build-where.js';
import { clampPageSize, parseCsv, parseSort } from '../shared/query-params.js';

const router = Router();

// NG-089: search workspace scope matches `listDiscoverableWorkspaceIds` (same as lists / home / query).

// GET /api/search/options
router.get('/options', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);

    const [workspaces, users, statuses, allTypes] = await Promise.all([
      discoverable.length
        ? prisma.workspace.findMany({
            where: { id: { in: discoverable } },
            select: { id: true, slug: true, name: true, type: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
      discoverable.length
        ? prisma.user.findMany({
            where: { memberships: { some: { workspaceId: { in: discoverable } } } },
            // Bounded list only. Evolve to autocomplete if needed.
            select: { id: true, email: true, fullName: true },
            orderBy: { createdAt: 'desc' },
            take: 250,
          })
        : Promise.resolve([]),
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
        users: { bounded: true, take: 250 },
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
    const typeKeys = parseCsv(req.query.typeKeys);
    const assigneeIds = parseCsv(req.query.assigneeIds);
    const reporterIds = parseCsv(req.query.reporterIds);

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

    const whereBase = buildActivitySearchWhere({
      effectiveWorkspaceIds,
      q,
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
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
                              : last.updatedAt.toISOString(),
            id: last.id,
          })
        : null;

    return res.json({
      items: items.map((a: any) => ({ ...a, updatedAt: a.updatedAt.toISOString() })),
      nextCursor,
      pageSize,
      totalCount,
    });
  } catch (error) {
    console.error('Search query error:', error);
    return res.status(500).json({ error: 'Failed to search activities' });
  }
});

// GET /api/search/export?format=csv
router.get('/export', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const { format = 'csv' } = req.query;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const { sortBy, sortOrder } = parseSort(req.query.sort);

    const filterWorkspaceIds = parseCsv(req.query.workspaceIds);
    const statusKeys = parseCsv(req.query.statusKeys);
    const typeKeys = parseCsv(req.query.typeKeys);
    const assigneeIds = parseCsv(req.query.assigneeIds);
    const reporterIds = parseCsv(req.query.reporterIds);
    const ids = parseCsv(req.query.ids);

    if (format !== 'csv') return res.status(400).json({ error: 'Only CSV format is supported' });

    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const allowed = new Set(discoverable);
    const effectiveWorkspaceIds =
      filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;

    if (effectiveWorkspaceIds.length === 0) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
      return res.send('Workspace,Key,Summary,Type,Status,Reporter,Assignee,Updated\n');
    }

    const where = {
      ...buildActivitySearchWhere({
        effectiveWorkspaceIds,
        q,
        assigneeIds,
        reporterIds,
        typeKeys,
        statusKeys,
      }),
      ...(ids.length > 0 ? { id: { in: ids } } : {}),
    };

    const orderBy = buildActivitySearchOrderBy(sortBy, sortOrder);

    const activities = await prisma.activity.findMany({
      where,
      select: {
        key: true,
        summary: true,
        updatedAt: true,
        workspace: { select: { slug: true, name: true } },
        activityType: { select: { name: true } },
        currentStatus: { select: { name: true } },
        reporter: { select: { email: true, fullName: true } },
        assignee: { select: { email: true, fullName: true } },
      },
      orderBy,
      take: 1000,
    });

    const headers = ['Workspace', 'Key', 'Summary', 'Type', 'Status', 'Reporter', 'Assignee', 'Updated'];
    const rows = activities.map((a) => [
      `${a.workspace.slug} — ${a.workspace.name}`,
      a.key,
      a.summary,
      a.activityType.name,
      a.currentStatus.name,
      a.reporter.fullName || a.reporter.email,
      a.assignee ? a.assignee.fullName || a.assignee.email : 'Unassigned',
      a.updatedAt.toISOString(),
    ]);

    const csv = [
      headers.join(','),
      ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
    return res.send(csv);
  } catch (error) {
    console.error('Search export error:', error);
    return res.status(500).json({ error: 'Failed to export search results' });
  }
});

export default router;

