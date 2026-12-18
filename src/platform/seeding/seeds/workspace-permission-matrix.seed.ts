import { WorkspaceRole } from '@prisma/client';
import prisma from '../../persistence/prisma.js';

/**
 * Default MVP0 matrix rows per workspace (relational only — NG-088).
 * Enforcement deferred to NG-044 / NG-090; this seeds baseline rows for all Permission × role columns.
 *
 * `true` = enabled for that role column. Guest/Member/Manager monotonic defaults aligned with product examples.
 */
const DEFAULT_ENABLED: Record<string, Partial<Record<WorkspaceRole, boolean>>> = {
  VIEW_ACTIVITIES: { GUEST: true, MEMBER: true, MANAGER: true },
  CREATE_ACTIVITIES: { MEMBER: true, MANAGER: true },
  EDIT_ACTIVITIES: { MEMBER: true, MANAGER: true },
  ARCHIVE_ACTIVITIES: { MEMBER: true, MANAGER: true },
  TRANSITION_ACTIVITIES: { MEMBER: true, MANAGER: true },
  ASSIGN_ACTIVITIES: { MEMBER: true, MANAGER: true },
  ASSIGNABLE_USER: { MEMBER: true, MANAGER: true },
  COMMENT: { GUEST: true, MEMBER: true, MANAGER: true },
  ADD_ATTACHMENTS: { MEMBER: true, MANAGER: true },
  MANAGE_MEMBERS: { MANAGER: true },
  MANAGE_BOARDS: { MANAGER: true },
  CONFIGURE_WORKSPACE: { MANAGER: true },
  VIEW_ARCHIVE: { MEMBER: true, MANAGER: true },
  RESTORE_ARCHIVED_ITEMS: { MANAGER: true },
  DELETE_ARCHIVED_ITEMS: { MANAGER: true },
  VIEW_WIKI: { GUEST: true, MEMBER: true, MANAGER: true },
  EDIT_WIKI: { MEMBER: true, MANAGER: true },
  COMMENT_WIKI: { GUEST: true, MEMBER: true, MANAGER: true },
  ARCHIVE_WIKI_PAGES: { MEMBER: true, MANAGER: true },
  MANAGE_WIKI: { MANAGER: true },
  VIEW_WHITEBOARD: { GUEST: true, MEMBER: true, MANAGER: true },
  EDIT_WHITEBOARD: { MEMBER: true, MANAGER: true },
  ARCHIVE_WHITEBOARDS: { MEMBER: true, MANAGER: true },
  MANAGE_WHITEBOARD: { MANAGER: true },
};

const ROLES: WorkspaceRole[] = ['GUEST', 'MEMBER', 'MANAGER'];

export async function ensureDefaultMatrixForWorkspace(workspaceId: string, db: import('@prisma/client').Prisma.TransactionClient = prisma): Promise<void> {
  const permissions = await db.permission.findMany({
    select: { id: true, code: true },
  });

  if (permissions.length === 0) {
    console.warn('ensureDefaultMatrixForWorkspace: Permission catalog empty — run seedPermissionsCatalog first');
    return;
  }

  for (const perm of permissions) {
    const flags = DEFAULT_ENABLED[perm.code];
    for (const role of ROLES) {
      const enabled = flags?.[role] === true;
      await db.workspaceRolePermission.upsert({
        where: {
          workspaceId_role_permissionId: {
            workspaceId,
            role,
            permissionId: perm.id,
          },
        },
        create: {
          workspaceId,
          role,
          permissionId: perm.id,
          enabled,
        },
        update: {
          enabled,
        },
      });
    }
  }
}

export async function ensureDefaultMatricesForAllWorkspaces(): Promise<void> {
  const workspaces = await prisma.workspace.findMany({ select: { id: true } });
  for (const w of workspaces) {
    await ensureDefaultMatrixForWorkspace(w.id);
  }
}

/** NG-099 Onboarding Desk: Guest + Member get all activity permissions enabled. */
export async function applyOnboardingDeskGuestMemberActivityOverrides(workspaceId: string): Promise<void> {
  const activityPerms = await prisma.permission.findMany({
    where: { category: 'activity' },
    select: { id: true, code: true },
  });
  const roles = ['GUEST', 'MEMBER'] as const;

  for (const perm of activityPerms) {
    for (const role of roles) {
      await prisma.workspaceRolePermission.upsert({
        where: {
          workspaceId_role_permissionId: {
            workspaceId,
            role,
            permissionId: perm.id,
          },
        },
        create: {
          workspaceId,
          role,
          permissionId: perm.id,
          enabled: true,
        },
        update: { enabled: true },
      });
    }
  }
}
