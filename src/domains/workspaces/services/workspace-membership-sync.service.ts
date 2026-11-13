import type { Prisma, WorkspaceRole, WorkspaceType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

const SYNC_ROLES: WorkspaceRole[] = ['MEMBER', 'MANAGER'];

/** NG-762 — portfolio Activities/Plan/child-workspaces federation (not membership sync). */
export const PORTFOLIO_ROLLUP_CHILD_TYPES: WorkspaceType[] = ['DEVELOPMENT', 'CUSTOM'];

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

/** DEVELOPMENT-only children — guest membership fan-out until NG-763 same-role Extra. */
export async function listDevelopmentChildWorkspaceIds(portfolioId: string): Promise<string[]> {
  const rows = await prisma.workspace.findMany({
    where: { parentId: portfolioId, type: 'DEVELOPMENT', lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

async function upsertSyncedGuest(
  tx: Prisma.TransactionClient,
  childWorkspaceId: string,
  userId: string,
  portfolioId: string,
  actorId: string
): Promise<'created' | 'skipped'> {
  const existing = await tx.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: childWorkspaceId, userId } },
    select: { role: true, syncedFromPortfolioId: true },
  });
  if (existing) {
    if (existing.role !== 'GUEST') return 'skipped';
    if (!existing.syncedFromPortfolioId) return 'skipped';
    if (existing.syncedFromPortfolioId !== portfolioId) return 'skipped';
    return 'skipped';
  }
  await tx.workspaceMembership.create({
    data: {
      workspaceId: childWorkspaceId,
      userId,
      role: 'GUEST',
      createdBy: actorId,
      syncedFromPortfolioId: portfolioId,
    },
  });
  return 'created';
}

export async function fanOutPortfolioMembersAsGuestOnChildren(
  portfolioId: string,
  userIds: string[],
  actorId: string
): Promise<void> {
  if (!userIds.length) return;
  const portfolio = await prisma.workspace.findUnique({
    where: { id: portfolioId },
    select: { type: true, ownerUserId: true },
  });
  if (!portfolio || portfolio.type !== 'PORTFOLIO') return;

  const childIds = await listDevelopmentChildWorkspaceIds(portfolioId);
  if (!childIds.length) return;

  await prisma.$transaction(async (tx) => {
    for (const userId of userIds) {
      if (userId === portfolio.ownerUserId) continue;
      for (const childId of childIds) {
        await upsertSyncedGuest(tx, childId, userId, portfolioId, actorId);
      }
    }
  });
}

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
      role: { in: SYNC_ROLES },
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
  await fanOutPortfolioMembersAsGuestOnChildren(portfolioId, userIds, actorId);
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
  return SYNC_ROLES.includes(role);
}
