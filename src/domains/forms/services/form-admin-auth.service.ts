import type { GlobalRole } from '@prisma/client';
import { getEffectiveWorkspaceRole } from '../../../platform/authz/workspace-authz.service.js';

export class FormAuthError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function assertCanManageForms(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string,
): Promise<void> {
  const role = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  if (
    role === 'INSTANCE_SYSTEM_ADMIN' ||
    role === 'WORKSPACE_OWNER' ||
    role === 'WORKSPACE_MANAGER'
  ) {
    return;
  }
  throw new FormAuthError(403, 'Not allowed to manage forms');
}

export async function assertCanDeleteForm(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string,
): Promise<void> {
  const role = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  if (role === 'INSTANCE_SYSTEM_ADMIN' || role === 'WORKSPACE_OWNER') return;
  throw new FormAuthError(403, 'Only a workspace owner or system admin can delete a form');
}

export function assertSystemAdmin(globalRole: GlobalRole): void {
  if (globalRole !== 'SYSTEM_ADMIN') {
    throw new FormAuthError(403, 'System admin only');
  }
}
