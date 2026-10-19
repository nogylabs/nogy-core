/** NG-506 — shared pagination constants and helpers for sprint/backlog lists. */

export const SPRINT_LIST_MAX_LIMIT = 100;
export const BACKLOG_DEFAULT_LIMIT = 50;
export const SPRINT_COLUMN_DEFAULT_LIMIT = 100;

/** Aligns with `nogira-ui` `UNASSIGNED_FILTER_ID`. */
export const UNASSIGNED_ASSIGNEE_FILTER_ID = '__nogira_unassigned__';

export type SprintListPageQuery = {
  limit: number;
  offset: number;
  search: string;
  assigneeIds: string[];
};

export type PaginatedListResult<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

export function parseSprintListPageQuery(
  query: Record<string, unknown>,
  defaultLimit: number,
): SprintListPageQuery {
  const limitRaw = Number(query.limit);
  const offsetRaw = Number(query.offset);
  const limit =
    Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(Math.floor(limitRaw), SPRINT_LIST_MAX_LIMIT)
      : defaultLimit;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? Math.floor(offsetRaw) : 0;
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const assigneeIds =
    typeof query.assigneeIds === 'string'
      ? query.assigneeIds
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  return { limit, offset, search, assigneeIds };
}

export function buildPaginatedListResult<T>(
  items: T[],
  total: number,
  limit: number,
  offset: number,
): PaginatedListResult<T> {
  return {
    items,
    total,
    limit,
    offset,
    hasMore: offset + items.length < total,
  };
}

export function parseAssigneeFilterIds(assigneeIds: string[]): {
  userIds: string[];
  includeUnassigned: boolean;
} {
  const userIds = assigneeIds.filter((id) => id !== UNASSIGNED_ASSIGNEE_FILTER_ID);
  const includeUnassigned = assigneeIds.includes(UNASSIGNED_ASSIGNEE_FILTER_ID);
  return { userIds, includeUnassigned };
}
