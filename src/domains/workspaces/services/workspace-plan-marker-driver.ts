import prisma from '../../../platform/persistence/prisma.js';

/**
 * Driver must be workspace Owner, Manager, or Member (excludes Guests / unlisted users).
 */
export async function assertWorkspaceDriverEligible(workspaceId: string, driverUserId: string): Promise<boolean> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      ownerUserId: true,
      memberships: {
        where: { userId: driverUserId, role: { in: ['MANAGER', 'MEMBER'] } },
        select: { userId: true },
        take: 1,
      },
    },
  });
  if (!ws) return false;
  if (ws.ownerUserId === driverUserId) return true;
  return ws.memberships.length > 0;
}
