import type { WorkspaceRole } from '@prisma/client';

/** Resolved workspace-facing role for matrix lookup (NG-044). */
export type EffectiveWorkspaceRole =
  | 'INSTANCE_SYSTEM_ADMIN'
  | 'INSTANCE_ADMIN'
  | 'WORKSPACE_OWNER'
  | 'WORKSPACE_MANAGER'
  | 'WORKSPACE_MEMBER'
  | 'WORKSPACE_GUEST_IMPLICIT'
  | 'NONE';

/** Catalog codes from permissions-catalog.seed.ts (NG-088). */
export const WORKSPACE_PERMISSION_CODES = [
  'VIEW_ACTIVITIES',
  'CREATE_ACTIVITIES',
  'EDIT_ACTIVITIES',
  'TRANSITION_ACTIVITIES',
  'ASSIGN_ACTIVITIES',
  'ASSIGNABLE_USER',
  'COMMENT',
  'ADD_ATTACHMENTS',
  'MANAGE_MEMBERS',
  'MANAGE_BOARDS',
  'CONFIGURE_WORKSPACE',
] as const;

export type WorkspacePermissionCode = (typeof WORKSPACE_PERMISSION_CODES)[number];

/** Matrix-editable permission codes (workspace + activity + wiki + whiteboard — NG-714). */
export const MATRIX_PERMISSION_CODES = [
  ...WORKSPACE_PERMISSION_CODES,
  'VIEW_ARCHIVE',
  'RESTORE_ARCHIVED_ITEMS',
  'DELETE_ARCHIVED_ITEMS',
  'ARCHIVE_ACTIVITIES',
  'VIEW_WIKI',
  'EDIT_WIKI',
  'COMMENT_WIKI',
  'ARCHIVE_WIKI_PAGES',
  'MANAGE_WIKI',
  'VIEW_WHITEBOARD',
  'EDIT_WHITEBOARD',
  'ARCHIVE_WHITEBOARDS',
  'MANAGE_WHITEBOARD',
] as const;

export type MatrixPermissionCode = (typeof MATRIX_PERMISSION_CODES)[number];

export type PermissionKey = WorkspacePermissionCode | MatrixPermissionCode | (string & {});

/** Permissions blocked for everyone (except global instance admins) when workspace is ARCHIVED (NG-044 / NG-091 contract). */
export const ARCHIVED_BLOCKED_PERMISSIONS: ReadonlySet<string> = new Set([
  'CREATE_ACTIVITIES',
  'EDIT_ACTIVITIES',
  'TRANSITION_ACTIVITIES',
  'ASSIGN_ACTIVITIES',
  'ADD_ATTACHMENTS',
  'MANAGE_MEMBERS',
  'MANAGE_BOARDS',
  'CONFIGURE_WORKSPACE',
  'ARCHIVE_ACTIVITIES',
  'ARCHIVE_WIKI_PAGES',
  'ARCHIVE_WHITEBOARDS',
  'EDIT_WIKI',
  'MANAGE_WIKI',
  'EDIT_WHITEBOARD',
  'MANAGE_WHITEBOARD',
]);

export function matrixRoleForEffective(role: EffectiveWorkspaceRole): WorkspaceRole | null {
  switch (role) {
    case 'INSTANCE_SYSTEM_ADMIN':
    case 'INSTANCE_ADMIN':
    case 'WORKSPACE_OWNER':
      return 'MANAGER';
    case 'WORKSPACE_MANAGER':
      return 'MANAGER';
    case 'WORKSPACE_MEMBER':
      return 'MEMBER';
    case 'WORKSPACE_GUEST_IMPLICIT':
      return 'GUEST';
    default:
      return null;
  }
}
