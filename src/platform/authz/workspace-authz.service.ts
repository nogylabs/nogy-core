import type { WorkspaceRole } from '@prisma/client';
import prisma from '../persistence/prisma.js';
import { isAdmin, isAdminOrSystemAdmin, isSystemAdmin } from '../../domains/access-control/policies/index.js';
import { WorkspaceAuthzError } from './workspace-authz.errors.js';
import {
  ARCHIVED_BLOCKED_PERMISSIONS,
  matrixRoleForEffective,
  type EffectiveWorkspaceRole,
  type PermissionKey,
} from './workspace-authz.types.js';

type GlobalRole = string | undefined;

async function loadWorkspaceGate(workspaceId: string) {
  return prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      ownerUserId: true,
      parentId: true,
      visibility: true,
      lifecycleStatus: true,
    },
  });
}

/**
 * NG-775-P9 — true when user owns any ancestor workspace (walk parentId chain).
 * Does not count the workspace itself (caller checks ownerUserId first).
 */
async function isAncestorWorkspaceOwner(userId: string, startParentId: string | null): Promise<boolean> {
  let parentId: string | null = startParentId;
  const seen = new Set<string>();
  while (parentId) {
    if (seen.has(parentId)) break;
    seen.add(parentId);
    const parent: { ownerUserId: string; parentId: string | null } | null =
      await prisma.workspace.findUnique({
        where: { id: parentId },
        select: { ownerUserId: true, parentId: true },
      });
    if (!parent) break;
    if (parent.ownerUserId === userId) return true;
    parentId = parent.parentId;
  }
  return false;
}

/**
 * NG-044 — single source of truth for workspace-scoped authorization.
 * Uses Prisma reads only (no nested domain services).
 */
export async function getEffectiveWorkspaceRole(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string
): Promise<EffectiveWorkspaceRole> {
  if (isSystemAdmin(globalRole)) return 'INSTANCE_SYSTEM_ADMIN';
  if (isAdmin(globalRole)) return 'INSTANCE_ADMIN';

  const ws = await loadWorkspaceGate(workspaceId);
  if (!ws) return 'NONE';

  if (ws.ownerUserId === userId) return 'WORKSPACE_OWNER';

  // NG-775-P9 — parent (ancestor) owner keeps owner-equivalent rights on sub-workspaces
  // even when another user is the child's ownerUserId.
  if (await isAncestorWorkspaceOwner(userId, ws.parentId)) {
    return 'WORKSPACE_OWNER';
  }

  const membership = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  if (membership) {
    if (membership.role === 'MANAGER') return 'WORKSPACE_MANAGER';
    if (membership.role === 'MEMBER') return 'WORKSPACE_MEMBER';
    if (membership.role === 'GUEST') return 'WORKSPACE_GUEST_IMPLICIT';
  }

  if (ws.visibility === 'OPEN') return 'WORKSPACE_GUEST_IMPLICIT';
  return 'NONE';
}

/**
 * Workspace ids eligible for **default discovery** (lists, search, pickers, home) — NG-089 Critical 5/6.
 * - **ARCHIVED** excluded for everyone (Critical 6).
 * - **ADMIN** / **SYSTEM_ADMIN**: all **ACTIVE** workspaces (incl. PRIVATE) — Critical 1.
 * - Others: **ACTIVE** and (owner OR explicit membership OR **OPEN** visibility).
 */
export async function listDiscoverableWorkspaceIds(
  userId: string,
  globalRole: GlobalRole
): Promise<string[]> {
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
    const rows = await prisma.workspace.findMany({
      where: { lifecycleStatus: 'ACTIVE' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => r.id);
  }

  const owned = await prisma.workspace.findMany({
    where: { ownerUserId: userId, lifecycleStatus: 'ACTIVE' },
    select: { id: true, parentId: true, rootId: true },
  });
  const ownedIds = owned.map((w) => w.id);
  // Roots the user owns (portfolio / top-level) → all descendants via rootId.
  const ownedRootIds = owned
    .filter((w) => !w.parentId)
    .map((w) => w.id);

  const rows = await prisma.workspace.findMany({
    where: {
      lifecycleStatus: 'ACTIVE',
      OR: [
        { ownerUserId: userId },
        { memberships: { some: { userId } } },
        { visibility: 'OPEN' },
        // NG-775-P9 — direct children of any workspace I own
        ...(ownedIds.length ? [{ parentId: { in: ownedIds } }] : []),
        // …and full tree under owned top-level workspaces
        ...(ownedRootIds.length ? [{ rootId: { in: ownedRootIds } }] : []),
      ],
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((r) => r.id);
}

/** True if the user may see the workspace in discovery lists (omit when false). */
export async function canSeeWorkspaceInList(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string
): Promise<boolean> {
  const gate = await loadWorkspaceGate(workspaceId);
  if (!gate || gate.lifecycleStatus === 'ARCHIVED') {
    return false;
  }
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
    return true;
  }
  const role = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  return role !== 'NONE';
}

async function matrixAllows(
  workspaceId: string,
  matrixRole: WorkspaceRole,
  permissionCode: string
): Promise<boolean> {
  const perm = await prisma.permission.findUnique({
    where: { code: permissionCode },
    select: { id: true },
  });
  if (!perm) return false;

  const row = await prisma.workspaceRolePermission.findUnique({
    where: {
      workspaceId_role_permissionId: {
        workspaceId,
        role: matrixRole,
        permissionId: perm.id,
      },
    },
    select: { enabled: true },
  });
  return row?.enabled === true;
}

/**
 * Permission evaluation. `workspaceId === null` reserved for future global keys (NG-044 Critical 3) — currently false.
 */
export async function can(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string | null,
  permission: PermissionKey
): Promise<boolean> {
  if (workspaceId === null) {
    return false;
  }

  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
    return true;
  }

  const effective = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  if (effective === 'NONE') return false;

  const ws = await loadWorkspaceGate(workspaceId);
  if (!ws) return false;

  if (ws.lifecycleStatus === 'ARCHIVED' && ARCHIVED_BLOCKED_PERMISSIONS.has(String(permission))) {
    return false;
  }

  const matrixRole = matrixRoleForEffective(effective);
  if (!matrixRole) return false;

  return matrixAllows(workspaceId, matrixRole, String(permission));
}

export type AssertCanOptions = {
  /** When true, denied access uses 403 (direct resource). When false, caller may map to 404 for discovery. */
  directResource?: boolean;
};

export async function assertCan(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string | null,
  permission: PermissionKey,
  options?: AssertCanOptions
): Promise<void> {
  const allowed = await can(userId, globalRole, workspaceId, permission);
  if (allowed) return;

  const status: 403 | 404 = options?.directResource === false ? 404 : 403;
  throw new WorkspaceAuthzError('Access denied', status);
}

/** Readable workspace surface: at least implicit guest on OPEN, member, manager, owner, or instance role. */
export async function assertWorkspaceReadable(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string
): Promise<void> {
  const effective = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
  if (effective === 'NONE') {
    throw new WorkspaceAuthzError('Access denied', 403);
  }
}

export type GovernanceLifecycleFilter = 'ALL' | 'ACTIVE' | 'ARCHIVED';

/** Admin/system-admin listing for governance UIs (includes ARCHIVED). Others → discoverable ACTIVE only (NG-091). */
export async function listWorkspaceIdsForGovernanceListing(
  userId: string,
  globalRole: GlobalRole,
  lifecycle: GovernanceLifecycleFilter
): Promise<string[]> {
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
    const where =
      lifecycle === 'ALL'
        ? {}
        : { lifecycleStatus: lifecycle === 'ACTIVE' ? ('ACTIVE' as const) : ('ARCHIVED' as const) };
    const rows = await prisma.workspace.findMany({
      where,
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => r.id);
  }
  return listDiscoverableWorkspaceIds(userId, globalRole);
}

/** Restore ARCHIVED → ACTIVE: Owner or INSTANCE_ADMIN / INSTANCE_SYSTEM_ADMIN (NG-091 Critical 4). */
export async function assertCanRestoreWorkspace(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string
): Promise<void> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { lifecycleStatus: true, ownerUserId: true, parentId: true },
  });
  if (!ws) {
    throw new WorkspaceAuthzError('Workspace not found', 404);
  }
  if (ws.lifecycleStatus !== 'ARCHIVED') {
    throw new WorkspaceAuthzError('Workspace is not archived', 400);
  }
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
    return;
  }
  if (ws.ownerUserId === userId) {
    return;
  }
  // NG-775-P9 — parent/ancestor owner may restore archived sub-workspaces
  if (await isAncestorWorkspaceOwner(userId, ws.parentId)) {
    return;
  }
  throw new WorkspaceAuthzError('Access denied', 403);
}

/** Permanent delete: ADMIN + SYSTEM_ADMIN only; workspace must already be ARCHIVED (NG-091 Q91.1). */
export async function assertCanPurgeWorkspace(
  userId: string,
  globalRole: GlobalRole,
  workspaceId: string
): Promise<void> {
  if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
    throw new WorkspaceAuthzError('Access denied', 403);
  }
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { lifecycleStatus: true },
  });
  if (!ws) {
    throw new WorkspaceAuthzError('Workspace not found', 404);
  }
  if (ws.lifecycleStatus !== 'ARCHIVED') {
    throw new WorkspaceAuthzError('Only archived workspaces can be permanently deleted', 400);
  }
}
