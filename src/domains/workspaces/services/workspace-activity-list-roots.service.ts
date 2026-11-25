import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

/**
 * NG-779-P7 Part B / NGB-117 — non-rollup Activities `listMode=roots`.
 *
 * ROOT = activity in this workspace whose parent is not visible in this workspace's tree
 *      = parentId IS NULL OR parent.workspaceId <> workspaceId
 *
 * A parent in another workspace (including when that parent is archived) still counts as
 * outside → the row is a list root. Same-workspace parents keep the child out of the roots list.
 *
 * Pure / sync — shared by GET …/activities (roots) and GET …/activities/highlight-offset.
 */
export function buildRootsWhere(
  workspaceId: string,
  filterWhere: Prisma.ActivityWhereInput,
): Prisma.ActivityWhereInput {
  return {
    AND: [
      filterWhere,
      {
        OR: [
          { parentId: null },
          { parent: { workspaceId: { not: workspaceId } } },
        ],
      },
    ],
  };
}

/** Pure membership helper for unit tests / docs (mirrors buildRootsWhere semantics). */
export function isWorkspaceListRoot(params: {
  workspaceId: string;
  parentId: string | null | undefined;
  parentWorkspaceId: string | null | undefined;
}): boolean {
  if (!params.parentId) return true;
  // Missing parent row or other workspace → outside this workspace's tree
  if (!params.parentWorkspaceId || params.parentWorkspaceId !== params.workspaceId) return true;
  return false;
}

/**
 * NG-779-P7-perf-opt Phase 1 — page-bounded, workspace-scoped expand presence.
 *
 * Replaces Prisma `_count.children` (global GROUP BY parentId over the whole Activity table).
 * Only parents on the current page are probed; only non-archived children in `workspaceId` count.
 */
export async function loadWorkspaceTreeHasChildrenSet(
  workspaceId: string,
  parentIds: string[],
): Promise<Set<string>> {
  const ids = [...new Set(parentIds.filter(Boolean))];
  if (ids.length === 0) return new Set();

  const groups = await prisma.activity.groupBy({
    by: ['parentId'],
    where: {
      workspaceId,
      archivedAt: null,
      parentId: { in: ids },
    },
    _count: { _all: true },
  });

  const out = new Set<string>();
  for (const g of groups) {
    if (g.parentId && g._count._all > 0) out.add(g.parentId);
  }
  return out;
}
