/**
 * NG-605-P2: Activity FTS Engine — single canonical entrypoint for activity text search.
 *
 * R605.P2.1 — new activity text search surfaces MUST use this module.
 * R605.P2.3 — surfaces must not invent their own text matching.
 * R605.P2.4 — client filters may intersect engine id sets only.
 */
import {
  queryActivityIdsWithFts,
  type ActivityFtsFilterArgs,
} from './activity-fts-search.service.js';

export type ActivitySearchMatchIdsArgs = {
  workspaceId: string;
  q: string;
  assigneeIds?: string[];
  reporterIds?: string[];
  typeKeys?: string[];
  statusKeys?: string[];
  excludeIds?: string[];
  limit?: number;
};

export type WorkspaceActivityListSearchArgs = {
  workspaceId: string;
  q: string;
  assigneeIds: string[];
  reporterIds: string[];
  typeKeys: string[];
  statusKeys: string[];
  skip: number;
  take: number;
};

export const MIN_TEXT_QUERY_LEN = 2;
export const MATCH_IDS_DEFAULT_LIMIT = 5000;

function orderRowsByIds<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const order = new Map(ids.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** Workspace-scoped FTS id search with optional structured filters. */
export async function searchActivityIds(
  args: ActivityFtsFilterArgs & { skip?: number; take?: number },
): Promise<{ ids: string[]; totalCount: number }> {
  const q = args.q.trim();
  if (!q || args.workspaceIds.length === 0 || q.length < MIN_TEXT_QUERY_LEN) {
    return { ids: [], totalCount: 0 };
  }

  return queryActivityIdsWithFts(args, {
    skip: args.skip ?? 0,
    take: args.take ?? MATCH_IDS_DEFAULT_LIMIT,
  });
}

/** Board / match-ids helper — relevance-ordered ids in one workspace. */
export async function searchActivityIdsInWorkspace(args: ActivitySearchMatchIdsArgs): Promise<string[]> {
  const q = args.q.trim();
  if (q.length < MIN_TEXT_QUERY_LEN) return [];

  const { ids } = await searchActivityIds({
    workspaceIds: [args.workspaceId],
    q,
    assigneeIds: args.assigneeIds,
    reporterIds: args.reporterIds,
    typeKeys: args.typeKeys,
    statusKeys: args.statusKeys,
    excludeIds: args.excludeIds,
    take: args.limit ?? MATCH_IDS_DEFAULT_LIMIT,
  });
  return ids;
}

/**
 * Workspace flat activity list when q ≥ 2 — FTS relevance order.
 * Returns null when q is too short so caller uses non-FTS list paths.
 */
export async function runWorkspaceActivityListSearch(
  args: WorkspaceActivityListSearchArgs,
): Promise<{ ids: string[]; totalCount: number } | null> {
  const q = args.q.trim();
  if (q.length < MIN_TEXT_QUERY_LEN) return null;

  return searchActivityIds({
    workspaceIds: [args.workspaceId],
    q,
    assigneeIds: args.assigneeIds,
    reporterIds: args.reporterIds,
    typeKeys: args.typeKeys,
    statusKeys: args.statusKeys,
    skip: args.skip,
    take: args.take,
  });
}

/**
 * NG-746 PR1 — Prisma where fragment for Activity text `q` via FTS (intersect with other filters).
 * Short q (below MIN_TEXT_QUERY_LEN): key-only ILIKE (no summary contains).
 */
export async function activityTextQWhereForWorkspace(
  workspaceId: string,
  q: string,
): Promise<{ id: { in: string[] } } | { OR: Array<Record<string, unknown>> } | undefined> {
  const trimmed = q.trim();
  if (!trimmed) return undefined;
  if (trimmed.length < MIN_TEXT_QUERY_LEN) {
    return {
      OR: [
        { key: { startsWith: trimmed, mode: 'insensitive' } },
        { key: { contains: trimmed, mode: 'insensitive' } },
      ],
    };
  }
  const ids = await searchActivityIdsInWorkspace({
    workspaceId,
    q: trimmed,
    limit: MATCH_IDS_DEFAULT_LIMIT,
  });
  return { id: { in: ids } };
}

export { orderRowsByIds };
