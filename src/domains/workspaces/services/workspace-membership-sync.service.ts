import type { Prisma, WorkspaceRole, WorkspaceType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

/** NG-762 — portfolio Activities/Plan/child-workspaces federation (not membership sync). */
/** NG-775 — Ops/BizDev/Marketing roll up under Portfolio like DEVELOPMENT. */
export const PORTFOLIO_ROLLUP_CHILD_TYPES: WorkspaceType[] = [
  'DEVELOPMENT',
  'CUSTOM',
  'OPS',
  'SERVICE_DESK',
  'DOCUMENTATION',
  'BIZ_DEV',
  'MARKETING',
];

export async function listPortfolioRollupChildWorkspaceIds(portfolioId: string): Promise<string[]> {
  const rows = await prisma.workspace.findMany({
    where: {
      parentId: portfolioId,
      type: { in: PORTFOLIO_ROLLUP_CHILD_TYPES },
      lifecycleStatus: 'ACTIVE',
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** DEVELOPMENT-only children — used by rollup bridge meta preference (NG-764). */
export async function listDevelopmentChildWorkspaceIds(portfolioId: string): Promise<string[]> {
  const rows = await prisma.workspace.findMany({
    where: { parentId: portfolioId, type: 'DEVELOPMENT', lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** NG-763 — all ACTIVE direct children of any parent (Access fan-out). */
export async function listDirectActiveChildWorkspaceIds(parentId: string): Promise<string[]> {
  const rows = await prisma.workspace.findMany({
    where: { parentId, lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function countDirectActiveChildren(parentId: string): Promise<number> {
  return prisma.workspace.count({
    where: { parentId, lifecycleStatus: 'ACTIVE' },
  });
}

async function upsertSyncedSameRole(
  tx: Prisma.TransactionClient,
  childWorkspaceId: string,
  userId: string,
  parentWorkspaceId: string,
  role: WorkspaceRole,
  actorId: string
): Promise<'created' | 'skipped'> {
  const existing = await tx.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: childWorkspaceId, userId } },
    select: { role: true, syncedFromPortfolioId: true },
  });
  if (existing) {
    // Q763.2 A — keep existing child role
    return 'skipped';
  }
  await tx.workspaceMembership.create({
    data: {
      workspaceId: childWorkspaceId,
      userId,
      role,
      createdBy: actorId,
      syncedFromPortfolioId: parentWorkspaceId,
    },
  });
  return 'created';
}

/**
 * NG-763 — opt-in same-role fan-out to all ACTIVE direct children.
 * Replaces silent PORTFOLIO→GUEST-on-DEVELOPMENT fan-out.
 */
export async function fanOutParentMembersSameRoleOnChildren(
  parentWorkspaceId: string,
  userIds: string[],
  role: WorkspaceRole,
  actorId: string
): Promise<{ created: number; skipped: number; childCount: number }> {
  if (!userIds.length) return { created: 0, skipped: 0, childCount: 0 };

  const parent = await prisma.workspace.findUnique({
    where: { id: parentWorkspaceId },
    select: { ownerUserId: true },
  });
  if (!parent) return { created: 0, skipped: 0, childCount: 0 };

  const childIds = await listDirectActiveChildWorkspaceIds(parentWorkspaceId);
  if (!childIds.length) return { created: 0, skipped: 0, childCount: 0 };

  let created = 0;
  let skipped = 0;
  await prisma.$transaction(async (tx) => {
    for (const userId of userIds) {
      if (userId === parent.ownerUserId) {
        skipped += childIds.length;
        continue;
      }
      for (const childId of childIds) {
        const result = await upsertSyncedSameRole(tx, childId, userId, parentWorkspaceId, role, actorId);
        if (result === 'created') created += 1;
        else skipped += 1;
      }
    }
  });
  return { created, skipped, childCount: childIds.length };
}

/** @deprecated Prefer fanOutParentMembersSameRoleOnChildren — kept for backfill callers until migrated. */
export async function fanOutPortfolioMembersAsGuestOnChildren(
  portfolioId: string,
  userIds: string[],
  actorId: string
): Promise<void> {
  await fanOutParentMembersSameRoleOnChildren(portfolioId, userIds, 'GUEST', actorId);
}

/** NG-763 — remove memberships on all ACTIVE children when operator opts in. */
export async function revokeMembershipsOnDirectChildren(
  parentWorkspaceId: string,
  userId: string
): Promise<number> {
  const childIds = await listDirectActiveChildWorkspaceIds(parentWorkspaceId);
  if (!childIds.length) return 0;

  const result = await prisma.workspaceMembership.deleteMany({
    where: {
      workspaceId: { in: childIds },
      userId,
      role: { in: ['GUEST', 'MEMBER', 'MANAGER'] },
    },
  });
  return result.count;
}

/** Legacy: only synced GUEST rows on DEVELOPMENT children. */
export async function revokeSyncedGuestsForPortfolioMember(
  portfolioId: string,
  userId: string
): Promise<void> {
  const childIds = await listDevelopmentChildWorkspaceIds(portfolioId);
  if (!childIds.length) return;

  await prisma.workspaceMembership.deleteMany({
    where: {
      workspaceId: { in: childIds },
      userId,
      role: 'GUEST',
      syncedFromPortfolioId: portfolioId,
    },
  });
}

export async function listPortfolioMemberUserIdsForGuestBackfill(portfolioId: string): Promise<string[]> {
  const portfolio = await prisma.workspace.findUnique({
    where: { id: portfolioId },
    select: { ownerUserId: true },
  });
  if (!portfolio) return [];

  const memberships = await prisma.workspaceMembership.findMany({
    where: {
      workspaceId: portfolioId,
      role: { in: ['MEMBER', 'MANAGER'] },
    },
    select: { userId: true },
  });
  return memberships.map((m) => m.userId);
}

export async function backfillGuestsOnNewChild(
  childWorkspaceId: string,
  portfolioId: string,
  actorId: string
): Promise<void> {
  const userIds = await listPortfolioMemberUserIdsForGuestBackfill(portfolioId);
  await fanOutParentMembersSameRoleOnChildren(portfolioId, userIds, 'GUEST', actorId);
}

export async function recalcGuestsOnChildReparent(
  childWorkspaceId: string,
  oldPortfolioId: string | null,
  newPortfolioId: string | null,
  actorId: string
): Promise<void> {
  if (oldPortfolioId) {
    const members = await listPortfolioMemberUserIdsForGuestBackfill(oldPortfolioId);
    for (const userId of members) {
      await revokeSyncedGuestsForPortfolioMember(oldPortfolioId, userId);
    }
  }
  if (newPortfolioId) {
    await backfillGuestsOnNewChild(childWorkspaceId, newPortfolioId, actorId);
  }
}

export function shouldSyncMembershipRole(role: WorkspaceRole): boolean {
  return role === 'MEMBER' || role === 'MANAGER';
}
