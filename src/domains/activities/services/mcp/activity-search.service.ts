import prisma from '../../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../../platform/authz/workspace-authz.service.js';
import {
  MATCH_IDS_DEFAULT_LIMIT,
  MIN_TEXT_QUERY_LEN,
  searchActivityIds,
} from '../../../search/services/activity-fts-engine.service.js';

/**
 * NG-724-P9-B / NG-746 PR1 — MCP activity search.
 * Text `q` (≥2) uses Activity FTS engine (same membership as UI/Home/boards).
 */

const ALLOWED_FIELDS = [
  'key',
  'summary',
  'description',
  'statusKey',
  'typeKey',
  'workspaceId',
  'parentId',
  'assigneeId',
  'reporterId',
  'updatedAt',
] as const;
type AllowedField = (typeof ALLOWED_FIELDS)[number];

export type ActivitySearchParams = {
  actorId: string;
  globalRole?: string;
  workspaceIds?: string[];
  statusKeys?: string[];
  typeKeys?: string[];
  assigneeIds?: string[];
  reporterIds?: string[];
  parentIds?: string[];
  q?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  pageSize?: number;
  cursor?: string;
  fields?: string[];
};

export type ActivitySearchRow = {
  id: string;
  key: string;
  summary: string;
  description: string | null;
  statusKey: string | null;
  typeKey: string | null;
  workspaceId: string;
  parentId: string | null;
  assigneeId: string | null;
  reporterId: string | null;
  updatedAt: string;
};

export type ActivitySearchResult = {
  items: Array<Partial<ActivitySearchRow> & { id: string }>;
  nextCursor: string | null;
  totalCount: number;
  pageSize: number;
};

type Cursor = { value: string; id: string };

function decodeCursor(raw?: string): Cursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as Cursor;
    if (typeof parsed?.value !== 'string' || typeof parsed?.id !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64');
}

function cleanStringArray(input?: string[]): string[] {
  if (!Array.isArray(input)) return [];
  return input.map((s) => (typeof s === 'string' ? s.trim() : '')).filter((s) => s.length > 0);
}

function selectFields(params: ActivitySearchParams): AllowedField[] | null {
  const requested = cleanStringArray(params.fields);
  if (requested.length === 0) return null;
  return requested.filter((f): f is AllowedField =>
    (ALLOWED_FIELDS as readonly string[]).includes(f),
  );
}

export async function mcpSearchActivities(params: ActivitySearchParams): Promise<ActivitySearchResult> {
  const pageSize = Number.isFinite(params.pageSize as number)
    ? Math.min(Math.max(Math.floor(params.pageSize as number), 1), 200)
    : 50;

  const discoverable = await listDiscoverableWorkspaceIds(params.actorId, params.globalRole);
  if (discoverable.length === 0) {
    return { items: [], nextCursor: null, totalCount: 0, pageSize };
  }

  const allowed = new Set(discoverable);
  const filterWorkspaceIds = cleanStringArray(params.workspaceIds);
  const effectiveWorkspaceIds =
    filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;
  if (effectiveWorkspaceIds.length === 0) {
    return { items: [], nextCursor: null, totalCount: 0, pageSize };
  }

  const statusKeys = cleanStringArray(params.statusKeys);
  const typeKeys = cleanStringArray(params.typeKeys);
  const assigneeIds = cleanStringArray(params.assigneeIds);
  const reporterIds = cleanStringArray(params.reporterIds);
  const parentIds = cleanStringArray(params.parentIds);
  const q = typeof params.q === 'string' ? params.q.trim() : '';

  const updatedAt: Record<string, Date> = {};
  if (params.updatedAfter && !Number.isNaN(Date.parse(params.updatedAfter))) {
    updatedAt.gte = new Date(params.updatedAfter);
  }
  if (params.updatedBefore && !Number.isNaN(Date.parse(params.updatedBefore))) {
    updatedAt.lte = new Date(params.updatedBefore);
  }

  let ftsIds: string[] | null = null;
  let ftsTotalHint: number | null = null;
  if (q.length >= MIN_TEXT_QUERY_LEN) {
    const fts = await searchActivityIds({
      workspaceIds: effectiveWorkspaceIds,
      q,
      assigneeIds: assigneeIds.length ? assigneeIds : undefined,
      reporterIds: reporterIds.length ? reporterIds : undefined,
      typeKeys: typeKeys.length ? typeKeys : undefined,
      statusKeys: statusKeys.length ? statusKeys : undefined,
      skip: 0,
      take: MATCH_IDS_DEFAULT_LIMIT,
    });
    ftsIds = fts.ids;
    ftsTotalHint = fts.totalCount;
    if (ftsIds.length === 0) {
      return { items: [], nextCursor: null, totalCount: 0, pageSize };
    }
  }

  const whereBase: any = {
    workspaceId: { in: effectiveWorkspaceIds },
    archivedAt: null,
    ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
    ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
    ...(parentIds.length > 0 ? { parentId: { in: parentIds } } : {}),
    ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
    ...(statusKeys.length > 0 ? { currentStatus: { key: { in: statusKeys } } } : {}),
    ...(Object.keys(updatedAt).length > 0 ? { updatedAt } : {}),
    ...(ftsIds ? { id: { in: ftsIds } } : {}),
    ...(!ftsIds && q
      ? {
          OR: [
            { key: { startsWith: q, mode: 'insensitive' } },
            { key: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const where: any = { ...whereBase };
  const cursor = decodeCursor(params.cursor);
  if (cursor) {
    where.AND = [
      ...(where.AND || []),
      {
        OR: [
          { updatedAt: { lt: new Date(cursor.value) } },
          { updatedAt: new Date(cursor.value), id: { lt: cursor.id } },
        ],
      },
    ];
  }

  const [totalCount, rows] = await Promise.all([
    ftsTotalHint != null && !parentIds.length && !Object.keys(updatedAt).length
      ? Promise.resolve(ftsTotalHint)
      : prisma.activity.count({ where: whereBase }),
    prisma.activity.findMany({
      where,
      select: {
        id: true,
        key: true,
        summary: true,
        description: true,
        parentId: true,
        assigneeId: true,
        reporterId: true,
        workspaceId: true,
        updatedAt: true,
        activityType: { select: { key: true } },
        currentStatus: { select: { key: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
    }),
  ]);

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last ? encodeCursor({ value: last.updatedAt.toISOString(), id: last.id }) : null;

  const fields = selectFields(params);
  const items = page.map((r) => {
    const full: ActivitySearchRow = {
      id: r.id,
      key: r.key,
      summary: r.summary,
      description: r.description ?? null,
      statusKey: r.currentStatus?.key ?? null,
      typeKey: r.activityType?.key ?? null,
      workspaceId: r.workspaceId,
      parentId: r.parentId ?? null,
      assigneeId: r.assigneeId ?? null,
      reporterId: r.reporterId ?? null,
      updatedAt: r.updatedAt.toISOString(),
    };
    if (!fields) return full;
    const projected: Partial<ActivitySearchRow> & { id: string } = { id: full.id };
    for (const f of fields) {
      (projected as any)[f] = (full as any)[f];
    }
    return projected;
  });

  return { items, nextCursor, totalCount, pageSize };
}
