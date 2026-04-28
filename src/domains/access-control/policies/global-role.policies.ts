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
