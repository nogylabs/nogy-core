export {
  isSystemAdmin,
  isAdmin,
  isAdminOrSystemAdmin,
  canAdminManageUser,
  adminUserAllowedActions,
  adminCreatableRoles,
  SYSTEM_ADMIN_LOCKED_REASON,
} from './global-role.policies.js';
export type {
  AdminUserChange,
  AdminUserDecision,
  AdminUserAllowedActions,
  AdminUserRole,
} from './global-role.policies.js';
