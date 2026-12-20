import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { RegistryError } from './validation.js';

export type DeskCustomerRole = 'OWNER' | 'MANAGER' | 'MEMBER';

export type DeskCustomerActor = {
  userId: string;
  globalRole?: string;
};

export async function deskCustomerRole(workspaceId: string, actor: DeskCustomerActor): Promise<DeskCustomerRole> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true, lifecycleStatus: true, type: true },
  });
  if (!workspace) throw new RegistryError(404, 'Workspace not found');
  if (workspace.lifecycleStatus !== 'ACTIVE') throw new RegistryError(409, 'Workspace is archived');
  if (workspace.type !== 'SERVICE_DESK' && workspace.type !== 'DOCUMENTATION') throw new RegistryError(404, 'Service desk not found');
  if (workspace.ownerUserId === actor.userId || isAdminOrSystemAdmin(actor.globalRole)) return 'OWNER';
  const member = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actor.userId } },
    select: { role: true },
  });
  if (member?.role === 'MANAGER') return 'MANAGER';
  if (member?.role === 'MEMBER') return 'MEMBER';
  throw new RegistryError(403, 'Customers and access is limited to this desk');
}

export function canManageDeskCredentials(role: DeskCustomerRole) {
  return role === 'OWNER' || role === 'MANAGER';
}
