import type { ActivityStatusCategory } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { activityRowSelect } from '../shared/activity-row-select.js';
import type { DuePreset, SortBy, SortOrder } from '../shared/query-params.js';
import { buildActivitySearchOrderBy, buildActivitySearchWhere } from '../shared/build-where.js';
import type { CustomFieldFilter } from '../shared/field-filters.js';
import { searchActivityIds, MIN_TEXT_QUERY_LEN } from './activity-fts-engine.service.js';
import { cursorWhere, encodeCursor, type CursorValue } from '../shared/cursor.js';

export type RunActivitySearchQueryArgs = {
  effectiveWorkspaceIds: string[];
  q: string;
  assigneeIds: string[];
  reporterIds: string[];
  typeKeys: string[];
  statusKeys: string[];
  statusCategories: ActivityStatusCategory[];
  duePreset: DuePreset | null;
  openOnly: boolean;
  priorityIds: string[];
  labels: string[];
  customFieldFilters: CustomFieldFilter[];
  instanceTimezone: string;
  pageSize: number;
  sortBy: SortBy;
  sortOrder: SortOrder;
  cursor: CursorValue | null;
};

function orderRowsByIds<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const order = new Map(ids.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

function activityRecencyIso(row: {
  lastActivityAt?: Date | string | null;
  updatedAt?: Date | string | null;
  createdAt?: Date | string | null;
}): string {
  const stamp = row.lastActivityAt ?? row.updatedAt ?? row.createdAt ?? new Date(0);
  return stamp instanceof Date ? stamp.toISOString() : new Date(stamp).toISOString();
}

export async function runActivitySearchQuery(args: RunActivitySearchQueryArgs) {
  const useFts = args.q.trim().length >= MIN_TEXT_QUERY_LEN && args.sortBy !== 'lastActivity';
  const relevanceSkip =
    args.cursor?.sortBy === 'relevance' ? Math.max(0, parseInt(args.cursor.value, 10) || 0) : 0;

  if (useFts) {
    const { ids, totalCount } = await searchActivityIds({
      workspaceIds: args.effectiveWorkspaceIds,
      q: args.q,
      assigneeIds: args.assigneeIds,
      reporterIds: args.reporterIds,
      typeKeys: args.typeKeys,
      statusKeys: args.statusKeys,
      skip: relevanceSkip,
      take: args.pageSize + 1,
    });

    if (ids.length === 0) {
      return { items: [], totalCount, nextCursor: null as string | null };
    }

    const rows = await prisma.activity.findMany({
      where: { id: { in: ids } },
      select: activityRowSelect as any,
    });
    let ordered = orderRowsByIds(rows as any[], ids);

    const extraWhere = buildActivitySearchWhere({
      effectiveWorkspaceIds: args.effectiveWorkspaceIds,
      q: '',
      assigneeIds: args.assigneeIds,
      reporterIds: args.reporterIds,
      typeKeys: args.typeKeys,
      statusKeys: args.statusKeys,
      statusCategories: args.statusCategories,
      duePreset: args.duePreset,
      openOnly: args.openOnly,
      priorityIds: args.priorityIds,
      labels: args.labels,
      customFieldFilters: args.customFieldFilters,
      instanceTimezone: args.instanceTimezone,
    });
    const allowed = await prisma.activity.findMany({
      where: { AND: [extraWhere, { id: { in: ids } }] },
      select: { id: true },
    });
    const allowedSet = new Set(allowed.map((r) => r.id));
    ordered = ordered.filter((r) => allowedSet.has(r.id));

    const hasMore = ordered.length > args.pageSize;
    const items = hasMore ? ordered.slice(0, args.pageSize) : ordered;
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            sortBy: 'relevance' as SortBy,
            value: String(relevanceSkip + args.pageSize),
            id: last.id,
          })
        : null;

    return { items, totalCount, nextCursor };
  }

  const whereBase = buildActivitySearchWhere({
    effectiveWorkspaceIds: args.effectiveWorkspaceIds,
    q: args.q,
    assigneeIds: args.assigneeIds,
    reporterIds: args.reporterIds,
    typeKeys: args.typeKeys,
    statusKeys: args.statusKeys,
    statusCategories: args.statusCategories,
    duePreset: args.duePreset,
    openOnly: args.openOnly,
    priorityIds: args.priorityIds,
    labels: args.labels,
    customFieldFilters: args.customFieldFilters,
    instanceTimezone: args.instanceTimezone,
  });

  const where: any = { ...whereBase };
  const cursorClause = args.cursor ? cursorWhere(args.sortBy, args.sortOrder, args.cursor) : null;
  if (cursorClause) where.AND = [...(where.AND || []), cursorClause];

  const orderBy = buildActivitySearchOrderBy(args.sortBy, args.sortOrder);

  const [rows, totalCount] = await Promise.all([
    prisma.activity.findMany({
      where,
      select: activityRowSelect as any,
      orderBy,
      take: args.pageSize + 1,
    }) as any,
    prisma.activity.count({ where: whereBase }),
  ]);

  const hasMore = rows.length > args.pageSize;
  const items = hasMore ? rows.slice(0, args.pageSize) : rows;
  const last = items[items.length - 1];

  const nextCursor =
    hasMore && last
      ? encodeCursor({
          sortBy: args.sortBy,
          value:
            args.sortBy === 'lastActivity'
              ? activityRecencyIso(last)
              : args.sortBy === 'updatedAt'
                ? last.updatedAt.toISOString()
                : args.sortBy === 'key'
                  ? last.key
                  : args.sortBy === 'summary'
                    ? last.summary
                    : args.sortBy === 'priority'
                      ? String(last.priorityOption?.weight ?? -1)
                      : last.updatedAt.toISOString(),
          id: last.id,
        })
      : null;

  return { items, totalCount, nextCursor };
}
