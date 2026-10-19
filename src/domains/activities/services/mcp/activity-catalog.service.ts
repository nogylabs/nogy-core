import prisma from '../../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../../platform/authz/workspace-authz.service.js';

/**
 * NG-724-P9-B — activity catalog for the MCP surface.
 *
 * Returns the activity-scoped reference data a generic agent runtime needs to
 * validate its configuration at boot (does every configured type/status key
 * actually exist?). Named `activity catalog` rather than `metadata` because the
 * same shape will later carry priorities/boards/labels — all activity catalog
 * data — while wiki/users/repos/releases get their own catalogs.
 *
 * MVP returns workspaces/statuses/types/users (permission-filtered to the PAT
 * actor's discoverable workspaces). Validation logic lives in MOBA, not here.
 */

export type ActivityCatalog = {
  workspaces: Array<{ id: string; slug: string; name: string }>;
  statuses: Array<{ key: string; name: string; category: string }>;
  types: Array<{ key: string; name: string }>;
  users: Array<{ id: string; email: string | null; fullName: string | null }>;
};

export async function getActivityCatalog(args: {
  actorId: string;
  globalRole?: string;
  workspaceIds?: string[];
}): Promise<ActivityCatalog> {
  const discoverable = await listDiscoverableWorkspaceIds(args.actorId, args.globalRole);
  if (discoverable.length === 0) {
    return { workspaces: [], statuses: [], types: [], users: [] };
  }

  const requested = Array.isArray(args.workspaceIds)
    ? args.workspaceIds.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
    : [];
  const allowed = new Set(discoverable);
  const scope = requested.length > 0 ? requested.filter((id) => allowed.has(id)) : discoverable;
  if (scope.length === 0) {
    return { workspaces: [], statuses: [], types: [], users: [] };
  }

  const [workspaces, statuses, types, users] = await Promise.all([
    prisma.workspace.findMany({
      where: { id: { in: scope } },
      select: { id: true, slug: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.activityStatus.findMany({
      select: { key: true, name: true, category: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.activityType.findMany({
      select: { key: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { memberships: { some: { workspaceId: { in: scope } } } },
      select: { id: true, email: true, fullName: true },
      orderBy: { createdAt: 'desc' },
      take: 250,
    }),
  ]);

  return { workspaces, statuses, types, users };
}
