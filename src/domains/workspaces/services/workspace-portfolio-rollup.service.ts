import type { ActivityStatusCategory, WorkspaceType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import {
  federatedParentIdForTree,
  resolvePortfolioBridgeLevels,
  type PortfolioBridgeLevels,
} from '../../activities/services/cross-workspace-parent.validation.js';
import { buildActivitySearchWhere } from '../../search/shared/build-where.js';

export type { PortfolioBridgeLevels };
import {
  listDevelopmentChildWorkspaceIds,
  listPortfolioRollupChildWorkspaceIds,
} from './workspace-membership-sync.service.js';
import type { FlatRow } from './workspace-plan.service.js';

/** NG-779-P7 / NGB-117 — list filters for portfolio rollup (parity with non-rollup workspace list). */
export type PortfolioRollupListFilters = {
  q?: string;
  assigneeIds?: string[];
  reporterIds?: string[];
  typeKeys?: string[];
  statusKeys?: string[];
  statusCategories?: ActivityStatusCategory[];
};

export type RollupActivitySource = {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
};

export async function listReadableChildDevelopmentWorkspaceIds(
  portfolioId: string,
  userId: string,
  globalRole: string | undefined
): Promise<string[]> {
  /** NG-762: DEVELOPMENT + CUSTOM children the caller can read. */
  const childIds = await listPortfolioRollupChildWorkspaceIds(portfolioId);
  const readable: string[] = [];
  for (const childId of childIds) {
    try {
      await assertWorkspaceReadable(userId, globalRole, childId);
      readable.push(childId);
    } catch {
      /* omit inaccessible child */
    }
  }
  return readable;
}

export async function loadPortfolioRollupFlatRows(
  portfolioId: string,
  userId: string,
  globalRole: string | undefined
): Promise<{
  rows: FlatRow[];
  sourcesByWorkspaceId: Map<string, RollupActivitySource>;
  bridgeLevels: PortfolioBridgeLevels | null;
}> {
  const portfolio = await prisma.workspace.findUnique({
    where: { id: portfolioId },
    select: { id: true, name: true, slug: true, type: true },
  });
  if (!portfolio || portfolio.type !== 'PORTFOLIO') {
    throw new Error('NG-606: workspace is not a Portfolio');
  }

  await assertWorkspaceReadable(userId, globalRole, portfolioId);

  const childIds = await listReadableChildDevelopmentWorkspaceIds(portfolioId, userId, globalRole);
  const workspaceIds = [portfolioId, ...childIds];

  const workspaces = await prisma.workspace.findMany({
    where: { id: { in: workspaceIds } },
    select: { id: true, name: true, slug: true },
  });
  const sourcesByWorkspaceId = new Map<string, RollupActivitySource>();
  for (const w of workspaces) {
    sourcesByWorkspaceId.set(w.id, {
      workspaceId: w.id,
      workspaceName: w.name,
      workspaceSlug: w.slug,
    });
  }

  const rawActivities = await prisma.activity.findMany({
    where: { workspaceId: { in: workspaceIds }, archivedAt: null },
    select: {
      id: true,
      key: true,
      summary: true,
      parentId: true,
      workspaceId: true,
      assigneeId: true,
      startDate: true,
      dueDate: true,
      completedAt: true,
      rank: true,
      createdAt: true,
      activityType: { select: { key: true, name: true, icon: true, color: true } },
      currentStatus: { select: { category: true } },
      assignee: { select: { fullName: true, email: true } },
    },
    orderBy: [{ key: 'asc' }],
  });

  const federatedIdSet = new Set(rawActivities.map((a) => a.id));
  const rows: FlatRow[] = rawActivities.map((a) => ({
    id: a.id,
    key: a.key,
    summary: a.summary,
    parentId: federatedParentIdForTree(a.parentId, federatedIdSet),
    workspaceId: a.workspaceId,
    activityTypeKey: a.activityType.key,
    activityTypeName: a.activityType.name,
    activityTypeIcon: a.activityType.icon ?? 'Circle',
    activityTypeColor: a.activityType.color ?? '#667085',
    statusCategory: a.currentStatus.category,
    assigneeId: a.assigneeId,
    assigneeLabel: a.assignee?.fullName?.trim() || a.assignee?.email || 'Unassigned',
    startDate: a.startDate,
    dueDate: a.dueDate,
    completedAt: a.completedAt,
    rank: a.rank,
    createdAt: a.createdAt,
  }));

  const bridgeLevels =
    childIds.length > 0 ? await resolvePortfolioBridgeLevels(childIds[0]).catch(() => null) : null;

  return { rows, sourcesByWorkspaceId, bridgeLevels };
}

export async function loadPortfolioBridgeMeta(
  portfolioId: string
): Promise<PortfolioBridgeLevels | null> {
  // Prefer DEVELOPMENT for rollup DnD level anchor (NG-606); fall back to CUSTOM (NGB-102).
  // Parent-candidates always resolve bridge per child workspace — not this meta.
  const devIds = await listDevelopmentChildWorkspaceIds(portfolioId);
  if (devIds.length) return resolvePortfolioBridgeLevels(devIds[0]);
  const rollupIds = await listPortfolioRollupChildWorkspaceIds(portfolioId);
  if (!rollupIds.length) return null;
  return resolvePortfolioBridgeLevels(rollupIds[0]);
}

export async function assertPortfolioRollupAccess(
  workspaceId: string,
  userId: string,
  globalRole: string | undefined
): Promise<void> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { type: true },
  });
  if (!ws || ws.type !== 'PORTFOLIO') {
    throw new Error('NG-606: portfolio rollup requires a Portfolio workspace');
  }
  await assertWorkspaceReadable(userId, globalRole, workspaceId);
}

export function isPortfolioWorkspaceType(type: WorkspaceType): boolean {
  return type === 'PORTFOLIO';
}

/** Roots for federated list: parent null or parent outside visible set. */
export function filterRollupRootRows<T extends { parentId: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => r.parentId == null);
}

/**
 * NG-779-P7 / NGB-117: apply the same activity list filters used by non-portfolio
 * workspace lists. Parents that drop out of the filtered set are nulled so matching
 * children surface as synthetic roots (same federated-parent rule as load).
 */
export async function applyListFiltersToRollupFlatRows(
  flatRows: FlatRow[],
  filters: PortfolioRollupListFilters,
): Promise<FlatRow[]> {
  if (flatRows.length === 0) return flatRows;

  const q = (filters.q || '').trim();
  const assigneeIds = filters.assigneeIds || [];
  const reporterIds = filters.reporterIds || [];
  const typeKeys = filters.typeKeys || [];
  const statusKeys = filters.statusKeys || [];
  const statusCategories = filters.statusCategories || [];
  const hasFilters =
    assigneeIds.length > 0 ||
    reporterIds.length > 0 ||
    typeKeys.length > 0 ||
    statusKeys.length > 0 ||
    statusCategories.length > 0 ||
    q.length > 0;
  if (!hasFilters) return flatRows;

  const workspaceIds = [
    ...new Set(flatRows.map((r) => r.workspaceId).filter((id): id is string => Boolean(id))),
  ];
  if (workspaceIds.length === 0) return flatRows;
  const where = buildActivitySearchWhere({
    effectiveWorkspaceIds: workspaceIds,
    q,
    assigneeIds,
    reporterIds,
    typeKeys,
    statusKeys,
    statusCategories,
  });
  const matched = await prisma.activity.findMany({
    where,
    select: { id: true },
  });
  const matchedIds = new Set(matched.map((m) => m.id));
  return flatRows
    .filter((r) => matchedIds.has(r.id))
    .map((r) => ({
      ...r,
      parentId: r.parentId && matchedIds.has(r.parentId) ? r.parentId : null,
    }));
}
