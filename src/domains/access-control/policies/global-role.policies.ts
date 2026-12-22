type GlobalRole = 'SYSTEM_ADMIN' | 'ADMIN' | 'USER' | string;

export function isSystemAdmin(role?: GlobalRole): boolean {
  return role === 'SYSTEM_ADMIN';
}

export function isAdmin(role?: GlobalRole): boolean {
  return role === 'ADMIN';
}

export function isAdminOrSystemAdmin(role?: GlobalRole): boolean {
  return isSystemAdmin(role) || isAdmin(role);
}

/**
 * NGDEV-469 / NGB-110 (scope corrected in NGDEV-461-P8) — what an instance ADMIN may change through admin routes.
 * - SYSTEM_ADMIN may do everything.
 * - ADMIN fully manages USER and ADMIN accounts in any email domain.
 * - ADMIN may only archive / restore a SYSTEM_ADMIN account (no edit, credentials, role or delete).
 * - ADMIN may not change their own email/role/password/status here (self-service lives under /api/auth/me).
 * Assigning the SYSTEM_ADMIN role is checked separately (see adminCreatableRoles).
 */
export type AdminUserChange = {
  /** fullName, emailVerified, origin */
  profile?: boolean;
  email?: boolean;
  /** set a password directly or send a reset email */
  password?: boolean;
  globalRole?: boolean;
  /** archive / restore / enable toggle */
  lifecycle?: boolean;
  /** permanent delete (anonymize) */
  anonymize?: boolean;
};

export type AdminUserDecision = { ok: true } | { ok: false; message: string };

export const SYSTEM_ADMIN_LOCKED_REASON =
  'System Administrator accounts can only be archived or restored by an Administrator.';
const SELF_LOCKED_REASON =
  'Administrators cannot change their own email, role, password or status here; use your account settings';

export function canAdminManageUser(params: {
  actorRole?: GlobalRole;
  targetRole?: GlobalRole;
  isSelf: boolean;
  change: AdminUserChange;
}): AdminUserDecision {
  const { actorRole, targetRole, isSelf, change } = params;
  if (isSystemAdmin(actorRole)) return { ok: true };
  if (!isAdmin(actorRole)) return { ok: false, message: 'Administrator access required' };

  if (!isSelf && isSystemAdmin(targetRole)) {
    const lifecycleOnly =
      Boolean(change.lifecycle) &&
      !change.profile &&
      !change.email &&
      !change.password &&
      !change.globalRole &&
      !change.anonymize;
    return lifecycleOnly ? { ok: true } : { ok: false, message: SYSTEM_ADMIN_LOCKED_REASON };
  }
  if (isSelf && (change.email || change.password || change.globalRole || change.lifecycle || change.anonymize)) {
    return { ok: false, message: SELF_LOCKED_REASON };
  }
  return { ok: true };
}

export type AdminUserRole = 'USER' | 'ADMIN' | 'SYSTEM_ADMIN' | 'CUSTOMER';

const ALL_ROLES: AdminUserRole[] = ['USER', 'ADMIN', 'SYSTEM_ADMIN', 'CUSTOMER'];
const ADMIN_ASSIGNABLE: AdminUserRole[] = ['USER', 'ADMIN', 'CUSTOMER'];

/** Roles an actor may create or assign. ADMIN never gets SYSTEM_ADMIN. */
export function adminCreatableRoles(actorRole?: GlobalRole): AdminUserRole[] {
  if (isSystemAdmin(actorRole)) return [...ALL_ROLES];
  if (isAdmin(actorRole)) return [...ADMIN_ASSIGNABLE];
  return [];
}

/**
 * NGDEV-461-P7/P8 — UI-facing flags derived from canAdminManageUser so Settings → Users
 * never offers an action the write routes will refuse.
 */
export type AdminUserAllowedActions = {
  edit: boolean;
  editFullName: boolean;
  editEmail: boolean;
  editRole: boolean;
  assignableRoles: AdminUserRole[];
  editEmailVerified: boolean;
  setPassword: boolean;
  sendPasswordReset: boolean;
  changeOrigin: boolean;
  archive: boolean;
  restore: boolean;
  anonymize: boolean;
  lockedReason: string | null;
};

const NONE: AdminUserAllowedActions = {
  edit: false,
  editFullName: false,
  editEmail: false,
  editRole: false,
  assignableRoles: [],
  editEmailVerified: false,
  setPassword: false,
  sendPasswordReset: false,
  changeOrigin: false,
  archive: false,
  restore: false,
  anonymize: false,
  lockedReason: null,
};

export function adminUserAllowedActions(params: {
  actorRole?: GlobalRole;
  targetRole?: GlobalRole;
  isSelf: boolean;
  targetLifecycle: 'ACTIVE' | 'ARCHIVED' | 'ANONYMIZED' | string;
  /** Bootstrap SYSTEM-origin accounts cannot be archived or deleted (user-lifecycle-guards). */
  targetOrigin?: string | null;
  /** Target is the only ACTIVE SYSTEM_ADMIN left (user-lifecycle-guards). */
  isLastActiveSystemAdmin?: boolean;
}): AdminUserAllowedActions {
  const { actorRole, targetRole, isSelf, targetLifecycle } = params;

  if (targetLifecycle === 'ANONYMIZED') {
    return { ...NONE, lockedReason: 'Anonymized accounts cannot be changed.' };
  }
  if (!isAdminOrSystemAdmin(actorRole)) {
    return { ...NONE, lockedReason: 'Administrator access required' };
  }

  const ok = (change: AdminUserChange) => canAdminManageUser({ actorRole, targetRole, isSelf, change }).ok;
  const profileOk = ok({ profile: true });
  const emailOk = ok({ email: true });
  const roleOk = ok({ globalRole: true });
  const passwordOk = ok({ password: true });
  const lifecycleOk = ok({ lifecycle: true });
  const anonymizeOk = ok({ anonymize: true });

  const active = targetLifecycle === 'ACTIVE';
  const archived = targetLifecycle === 'ARCHIVED';
  const protectedOrigin = params.targetOrigin === 'SYSTEM';
  const lastSystemAdmin = Boolean(params.isLastActiveSystemAdmin);
  const removable = !protectedOrigin && !lastSystemAdmin;

  let lockedReason: string | null = null;
  if (isSelf && isAdmin(actorRole)) {
    lockedReason = 'Change your own email, role or password in My account.';
  } else if (!isSelf && isAdmin(actorRole) && isSystemAdmin(targetRole)) {
    lockedReason = SYSTEM_ADMIN_LOCKED_REASON;
  } else if (!isSelf && lastSystemAdmin && active) {
    lockedReason = 'The last active System Administrator cannot be archived or deleted.';
  } else if (!isSelf && protectedOrigin) {
    lockedReason = 'System accounts cannot be archived or deleted.';
  }

  return {
    edit: profileOk,
    editFullName: profileOk,
    editEmail: emailOk,
    editRole: roleOk,
    assignableRoles: roleOk ? adminCreatableRoles(actorRole) : [],
    editEmailVerified: profileOk && !isSelf,
    setPassword: passwordOk,
    sendPasswordReset: passwordOk && !isSelf,
    changeOrigin: isSystemAdmin(actorRole),
    archive: lifecycleOk && !isSelf && active && removable,
    restore: lifecycleOk && !isSelf && archived,
    anonymize: anonymizeOk && !isSelf && (active || archived) && removable,
    lockedReason,
  };
}
