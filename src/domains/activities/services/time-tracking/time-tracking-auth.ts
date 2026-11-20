import { getEffectiveWorkspaceRole } from '../../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../../platform/authz/workspace-authz.errors.js';

const MANAGE_OTHERS = new Set([
  'INSTANCE_SYSTEM_ADMIN',
  'INSTANCE_ADMIN',
  'WORKSPACE_OWNER',
  'WORKSPACE_MANAGER',
]);

export async function canManageOtherMembersTime(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string,
): Promise<boolean> {
  const role = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  return MANAGE_OTHERS.has(role);
}

export async function assertCanManageWorklogAuthor(args: {
  actorId: string;
  globalRole: string | undefined;
  workspaceId: string;
  authorUserId: string;
}): Promise<void> {
  if (args.actorId === args.authorUserId) return;
  const ok = await canManageOtherMembersTime(args.actorId, args.globalRole, args.workspaceId);
  if (!ok) throw new WorkspaceAuthzError('Only managers, owners, or admins can log time for others', 403);
}

export async function assertCanEditWorklog(args: {
  actorId: string;
  globalRole: string | undefined;
  workspaceId: string;
  authorUserId: string;
}): Promise<void> {
  await assertCanManageWorklogAuthor(args);
}
