import { isAdmin, isSystemAdmin } from '../../access-control/policies/index.js';
import { can, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import type { PermissionKey } from '../../../platform/authz/workspace-authz.types.js';

/**
 * NG-726-P6: resolve the workspace id list before any document query.
 * totalCount and keyset pages must both use this list. Do not filter rows after fetch.
 */
export async function resolveViewableWorkspaceIds(args: {
  userId: string;
  globalRole: string | undefined;
  requestedWorkspaceId: string | null;
  permission: PermissionKey;
}): Promise<string[]> {
  const discoverable = await listDiscoverableWorkspaceIds(args.userId, args.globalRole);
  const scoped = args.requestedWorkspaceId
    ? discoverable.filter((id) => id === args.requestedWorkspaceId)
    : discoverable;
  if (scoped.length === 0) return [];
  if (isSystemAdmin(args.globalRole) || isAdmin(args.globalRole)) return scoped;

  const checks = await Promise.all(
    scoped.map(async (workspaceId) => {
      const allowed = await can(args.userId, args.globalRole, workspaceId, args.permission);
      return allowed ? workspaceId : null;
    }),
  );
  return checks.filter((id): id is string => Boolean(id));
}
