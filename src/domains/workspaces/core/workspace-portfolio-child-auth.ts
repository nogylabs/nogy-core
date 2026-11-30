import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';

/** True when actor owns the workspace or has an explicit MANAGER membership. */
export async function isWorkspaceOwnerOrManager(
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true },
  });
  if (!ws) return false;
  if (ws.ownerUserId === userId) return true;
  const m = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  return m?.role === 'MANAGER';
}

/** Portfolio child create/link: instance admin/sysadmin or portfolio owner/manager. */
export async function canManagePortfolioChildren(
  userId: string,
  globalRole: string | undefined,
  portfolioId: string,
): Promise<boolean> {
  if (isAdminOrSystemAdmin(globalRole)) return true;
  return isWorkspaceOwnerOrManager(userId, portfolioId);
}

/**
 * Link orphan under portfolio: admin/sysadmin, or (portfolio owner/manager AND orphan owner/manager).
 */
export async function canLinkOrphanUnderPortfolio(
  userId: string,
  globalRole: string | undefined,
  portfolioId: string,
  orphanId: string,
): Promise<boolean> {
  if (isAdminOrSystemAdmin(globalRole)) return true;
  const [onPortfolio, onOrphan] = await Promise.all([
    isWorkspaceOwnerOrManager(userId, portfolioId),
    isWorkspaceOwnerOrManager(userId, orphanId),
  ]);
  return onPortfolio && onOrphan;
}
