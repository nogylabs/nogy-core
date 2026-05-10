import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';

const router = Router();

type SortBy = 'updatedAt' | 'key' | 'summary' | 'workspace' | 'type' | 'status' | 'assignee' | 'reporter';
type SortOrder = 'asc' | 'desc';

function parseCsv(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseSort(raw: unknown): { sortBy: SortBy; sortOrder: SortOrder } {
  if (typeof raw !== 'string' || !raw.trim()) return { sortBy: 'updatedAt', sortOrder: 'desc' };
  const [by, order] = raw.split(':').map((s) => s.trim());
  const sortBy: SortBy =
    by === 'updatedAt' ||
    by === 'key' ||
    by === 'summary' ||
    by === 'workspace' ||
    by === 'type' ||
    by === 'status' ||
    by === 'assignee' ||
    by === 'reporter'
      ? (by as SortBy)
      : 'updatedAt';
  const sortOrder: SortOrder = order === 'asc' ? 'asc' : 'desc';
  return { sortBy, sortOrder };
}

type CursorValue = { sortBy: SortBy; value: string; id: string };

function decodeCursor(raw: unknown): CursorValue | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const json = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as CursorValue;
    if (!parsed?.sortBy || typeof parsed.value !== 'string' || !parsed?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function encodeCursor(value: CursorValue): string {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}

function cursorWhere(sortBy: SortBy, sortOrder: SortOrder, cursor: CursorValue): any {
  if (sortBy !== cursor.sortBy) return null;

  const op = sortOrder === 'desc' ? 'lt' : 'gt';
  const v = cursor.value;

  const compound = (field: any) => ({
    OR: [
      { ...field(op, v) },
      { ...field('equals', v), id: { [op]: cursor.id } },
    ],
  });

  switch (sortBy) {
    case 'updatedAt':
      return compound((cmp: string, value: string) => ({ updatedAt: { [cmp]: new Date(value) } }));
    case 'key':
      return compound((cmp: string, value: string) => ({ key: { [cmp]: value } }));
    case 'summary':
      return compound((cmp: string, value: string) => ({ summary: { [cmp]: value } }));
    case 'workspace':
      return compound((cmp: string, value: string) => ({ workspace: { slug: { [cmp]: value } } }));
    case 'type':
      return compound((cmp: string, value: string) => ({ activityType: { name: { [cmp]: value } } }));
    case 'status':
      return compound((cmp: string, value: string) => ({ currentStatus: { name: { [cmp]: value } } }));
    case 'reporter':
      return compound((cmp: string, value: string) => ({ reporter: { email: { [cmp]: value } } }));
    case 'assignee':
      // Assignee can be null; treat nulls as empty-string for cursor comparisons.
      return compound((cmp: string, value: string) => ({
        OR: [
          { assignee: null, ...(cmp === 'lt' ? {} : {}) },
          { assignee: { email: { [cmp]: value } } },
        ],
      }));
    default:
      return null;
  }
}

// GET /api/activities/query/options
// Options for Search filters (NG-076 Phase 2)
router.get('/query/options', authenticateToken, async (req, res) => {
  try {
    const actorId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;

    const discoverable = await listDiscoverableWorkspaceIds(actorId, globalRole);
    if (discoverable.length === 0) {
      return res.json({ workspaces: [], users: [], types: [], statuses: [] });
    }

    const [workspaces, users, statuses] = await Promise.all([
      prisma.workspace.findMany({
        where: { id: { in: discoverable } },
        select: { id: true, slug: true, name: true, type: true },
        orderBy: { name: 'asc' },
      }),
      prisma.user.findMany({
        where: {
          memberships: { some: { workspaceId: { in: discoverable } } },
        },
        select: { id: true, email: true, fullName: true },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.activityStatus.findMany({
        select: { key: true, name: true, category: true, color: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    // BUG-076-06: Types must match Settings → Activity Types (global catalogue), not a single scheme.
    const allTypes = await prisma.activityType.findMany({
      select: { key: true, name: true, icon: true, color: true },
      orderBy: { name: 'asc' },
    });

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
        typesSource: { kind: 'catalogue' },
      },
    });
  } catch (error) {
    console.error('Activity query options error:', error);
    return res.status(500).json({ error: 'Failed to load query options' });
  }
});

// GET /api/activities/query
// MVP0 minimal global query runner for /home/search (NG-076 Phase 1)
// Deterministic cursor paging: ORDER BY updatedAt DESC, id DESC
router.get('/query', authenticateToken, async (req, res) => {
  try {
    const actorId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const pageSize = typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : 50;
    const { sortBy, sortOrder } = parseSort(req.query.sort);
    const cursor = decodeCursor(req.query.cursor);
    const filterWorkspaceIds = parseCsv(req.query.workspaceIds);
    const statusKeys = parseCsv(req.query.statusKeys);
    const typeKeys = parseCsv(req.query.typeKeys);
    const assigneeIds = parseCsv(req.query.assigneeIds);
    const reporterIds = parseCsv(req.query.reporterIds);

    const discoverable = await listDiscoverableWorkspaceIds(actorId, globalRole);
    if (discoverable.length === 0) {
      return res.json({ items: [], nextCursor: null, pageSize, totalCount: 0 });
    }

    const allowedWorkspaceIds = new Set(discoverable);
    const effectiveWorkspaceIds =
      filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowedWorkspaceIds.has(id)) : discoverable;

    if (effectiveWorkspaceIds.length === 0) {
      return res.json({ items: [], nextCursor: null, pageSize, totalCount: 0 });
    }

    const whereBase: any = {
      workspaceId: { in: effectiveWorkspaceIds },
      ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
      ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
      ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
      ...(statusKeys.length > 0 ? { currentStatus: { key: { in: statusKeys } } } : {}),
      ...(q
        ? {
            OR: [
              { key: { contains: q, mode: 'insensitive' } },
              { summary: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const where: any = { ...whereBase };
    const cursorClause = cursor ? cursorWhere(sortBy, sortOrder, cursor) : null;
    if (cursorClause) {
      where.AND = [...(where.AND || []), cursorClause];
    }

    const take = Number.isFinite(pageSize) ? Math.min(Math.max(pageSize, 1), 200) : 50;

    const orderBy = (() => {
      const ord = sortOrder === 'desc' ? ('desc' as const) : ('asc' as const);
      switch (sortBy) {
        case 'updatedAt':
          return [{ updatedAt: ord }, { id: ord }];
        case 'key':
          return [{ key: ord }, { id: ord }];
        case 'summary':
          return [{ summary: ord }, { id: ord }];
        case 'workspace':
          return [{ workspace: { slug: ord } }, { id: ord }];
        case 'type':
          return [{ activityType: { name: ord } }, { id: ord }];
        case 'status':
          return [{ currentStatus: { name: ord } }, { id: ord }];
        case 'reporter':
          return [{ reporter: { email: ord } }, { id: ord }];
        case 'assignee':
          return [{ assignee: { email: ord } }, { id: ord }];
        default:
          return [{ updatedAt: ord }, { id: ord }];
      }
    })();

    const totalCount = await prisma.activity.count({ where: whereBase });

    const rows = await prisma.activity.findMany({
      where,
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        workspace: { select: { id: true, slug: true, name: true } },
        activityType: { select: { key: true, name: true, icon: true, color: true } },
        currentStatus: { select: { key: true, name: true, color: true, category: true } },
        reporter: { select: { id: true, email: true, fullName: true } },
        assignee: { select: { id: true, email: true, fullName: true } },
      },
      orderBy,
      take: take + 1,
    });

    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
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
      items: items.map((a) => ({
        ...a,
        updatedAt: a.updatedAt.toISOString(),
      })),
      nextCursor,
      totalCount,
      pageSize: take,
    });
  } catch (error) {
    console.error('Activity query error:', error);
    return res.status(500).json({ error: 'Failed to query activities' });
  }
});

// GET /api/activities/query/export?format=csv
router.get('/query/export', authenticateToken, async (req, res) => {
  try {
    const actorId = (req as any).user.userId as string;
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

    if (format !== 'csv') {
      return res.status(400).json({ error: 'Only CSV format is supported' });
    }

    const discoverable = await listDiscoverableWorkspaceIds(actorId, globalRole);
    if (discoverable.length === 0) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
      return res.send('Workspace,Key,Summary,Type,Status,Reporter,Assignee,Updated\n');
    }

    const allowedWorkspaceIds = new Set(discoverable);
    const effectiveWorkspaceIds =
      filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowedWorkspaceIds.has(id)) : discoverable;

    if (effectiveWorkspaceIds.length === 0) {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
      return res.send('Workspace,Key,Summary,Type,Status,Reporter,Assignee,Updated\n');
    }

    const where: any = {
      workspaceId: { in: effectiveWorkspaceIds },
      ...(ids.length > 0 ? { id: { in: ids } } : {}),
      ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
      ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
      ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
      ...(statusKeys.length > 0 ? { currentStatus: { key: { in: statusKeys } } } : {}),
      ...(q
        ? {
            OR: [
              { key: { contains: q, mode: 'insensitive' } },
              { summary: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy =
      sortOrder === 'desc'
        ? [{ [sortBy]: 'desc' as const }, { id: 'desc' as const }]
        : [{ [sortBy]: 'asc' as const }, { id: 'asc' as const }];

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
    console.error('Activity query export error:', error);
    return res.status(500).json({ error: 'Failed to export activities' });
  }
});

export default router;

