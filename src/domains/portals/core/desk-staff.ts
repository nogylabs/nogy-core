import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import type { PermissionKey } from '../../../platform/authz/workspace-authz.types.js';

export async function isEligibleDeskUser(
  userId: string,
  workspaceId: string,
  permission: PermissionKey,
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { globalRole: true, isAccountEnabled: true, lifecycleStatus: true },
  });
  if (!user?.isAccountEnabled || user.lifecycleStatus !== 'ACTIVE' || user.globalRole === 'CUSTOMER') {
    return false;
  }
  return can(userId, user.globalRole, workspaceId, permission);
}

export async function deskNotificationRecipient(
  workspaceId: string,
  assigneeId: string | null | undefined,
): Promise<string | null> {
  if (assigneeId && (await isEligibleDeskUser(assigneeId, workspaceId, 'VIEW_ACTIVITIES'))) {
    return assigneeId;
  }
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true },
  });
  if (workspace && (await isEligibleDeskUser(workspace.ownerUserId, workspaceId, 'VIEW_ACTIVITIES'))) {
    return workspace.ownerUserId;
  }
  return null;
}
