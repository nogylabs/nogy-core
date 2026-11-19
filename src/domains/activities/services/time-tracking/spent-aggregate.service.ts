import type { Prisma } from '@prisma/client';
import prisma from '../../../../platform/persistence/prisma.js';

type Tx = Prisma.TransactionClient | typeof prisma;

/** Activity is excluded from current rollups when archived or soft-deleted. */
export function isExcludedFromCurrentRollups(row: {
  archivedAt: Date | null;
  deletedAt: Date | null;
}): boolean {
  return Boolean(row.archivedAt || row.deletedAt);
}

async function loadWorkspaceTree(workspaceId: string, tx: Tx) {
  return tx.activity.findMany({
    where: { workspaceId },
    select: {
      id: true,
      parentId: true,
      archivedAt: true,
      deletedAt: true,
      spentDirectMinutes: true,
    },
  });
}

/** True if this activity or any ancestor is archived/deleted. */
export function isBlockedByAncestorExclusion(
  activityId: string,
  byId: Map<string, { parentId: string | null; archivedAt: Date | null; deletedAt: Date | null }>,
): boolean {
  let cur: string | null = activityId;
  const seen = new Set<string>();
  while (cur) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const row = byId.get(cur);
    if (!row) break;
    if (isExcludedFromCurrentRollups(row)) return true;
    cur = row.parentId;
  }
  return false;
}

export async function sumDirectConfirmedMinutes(activityId: string, tx: Tx = prisma): Promise<number> {
  const agg = await tx.timeEntry.aggregate({
    where: { activityId, deletedAt: null },
    _sum: { minutes: true },
  });
  return agg._sum.minutes ?? 0;
}

export async function recomputeActivitySpentCaches(activityId: string, tx: Tx = prisma): Promise<void> {
  const activity = await tx.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true },
  });
  if (!activity) return;

  const tree = await loadWorkspaceTree(activity.workspaceId, tx);
  const byId = new Map(tree.map((r) => [r.id, r]));
  const childrenByParent = new Map<string, string[]>();
  for (const row of tree) {
    if (!row.parentId) continue;
    const list = childrenByParent.get(row.parentId) ?? [];
    list.push(row.id);
    childrenByParent.set(row.parentId, list);
  }

  // Recompute direct for this activity first
  const direct = await sumDirectConfirmedMinutes(activityId, tx);
  await tx.activity.update({
    where: { id: activityId },
    data: { spentDirectMinutes: direct },
  });

  // Walk ancestors including self to refresh children rollups
  const ancestors: string[] = [];
  let cur: string | null = activityId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    ancestors.push(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }

  for (const id of ancestors) {
    const childrenMinutes = sumEligibleDescendantDirect(id, childrenByParent, byId, /*excludeSelf*/ true);
    // Need fresh directs from DB for accuracy
    const freshDirects = await tx.activity.findMany({
      where: { workspaceId: activity.workspaceId },
      select: { id: true, spentDirectMinutes: true, parentId: true, archivedAt: true, deletedAt: true },
    });
    const freshById = new Map(freshDirects.map((r) => [r.id, r]));
    const freshChildren = new Map<string, string[]>();
    for (const row of freshDirects) {
      if (!row.parentId) continue;
      const list = freshChildren.get(row.parentId) ?? [];
      list.push(row.id);
      freshChildren.set(row.parentId, list);
    }
    const childrenSum = sumEligibleDescendantDirect(id, freshChildren, freshById, true);
    const self = freshById.get(id);
    await tx.activity.update({
      where: { id },
      data: {
        spentChildrenMinutes: childrenSum,
        aggregatesVersion: { increment: 1 },
        ...(id === activityId && self ? { spentDirectMinutes: self.spentDirectMinutes } : {}),
      },
    });
  }
}

function sumEligibleDescendantDirect(
  rootId: string,
  childrenByParent: Map<string, string[]>,
  byId: Map<string, { spentDirectMinutes: number; archivedAt: Date | null; deletedAt: Date | null; parentId?: string | null }>,
  excludeSelf: boolean,
): number {
  let total = 0;
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (excludeSelf && id === rootId) continue;
    if (isBlockedByAncestorExclusion(id, byId as any)) continue;
    const row = byId.get(id);
    if (!row || isExcludedFromCurrentRollups(row)) continue;
    total += row.spentDirectMinutes || 0;
    for (const kid of childrenByParent.get(id) ?? []) stack.push(kid);
  }
  return total;
}

export async function getTimeSummary(activityId: string) {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: {
      id: true,
      estimateMode: true,
      estimateMinutes: true,
      trackingMode: true,
      spentDirectMinutes: true,
      spentChildrenMinutes: true,
      effectiveEstimateMinutes: true,
      aggregatesVersion: true,
      assigneeId: true,
      archivedAt: true,
      deletedAt: true,
    },
  });
  if (!activity) return null;

  const { computePendingSuggestions } = await import('./time-suggestion.service.js');
  const { getDailyHoursMinutes } = await import(
    '../../../identity/services/working-calendar.service.js'
  );
  const [pending, dailyHoursMinutes] = await Promise.all([
    computePendingSuggestions(activityId),
    getDailyHoursMinutes(),
  ]);
  const direct = activity.spentDirectMinutes;
  const children = activity.spentChildrenMinutes;
  return {
    activityId,
    totalSpentMinutes: direct + children,
    directMinutes: direct,
    childrenMinutes: children,
    estimateMode: activity.estimateMode,
    estimateMinutes: activity.effectiveEstimateMinutes ?? activity.estimateMinutes,
    trackingMode: activity.trackingMode,
    pendingMinutes: pending.pendingMinutes,
    pendingSuggestions: pending.suggestions,
    openSessionId: pending.openSessionId,
    longRunning: pending.longRunning,
    aggregatesVersion: activity.aggregatesVersion,
    assigneeId: activity.assigneeId,
    dailyHoursMinutes,
  };
}
