import type { UserLifecycleStatus } from '@prisma/client';
import prisma from '../persistence/prisma.js';

export type AuthMethod = 'jwt' | 'pat';

export type AuthenticatedUser = {
  userId: string;
  email: string;
  globalRole: string;
  emailVerified: boolean;
  fullName: string | null;
  lifecycleStatus: UserLifecycleStatus;
  /** @deprecated NG-111 — mirror of ACTIVE; use lifecycleStatus */
  isAccountEnabled: boolean;
};

const userSelect = {
  id: true,
  email: true,
  globalRole: true,
  emailVerified: true,
  fullName: true,
  lifecycleStatus: true,
  isAccountEnabled: true,
} as const;

export async function loadUserForAuth(userId: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: userSelect,
  });
  return account?.globalRole==='CUSTOMER' ? null : account;
}

export function toReqUser(user: {
  id: string;
  email: string | null;
  globalRole: string;
  emailVerified: boolean;
  fullName: string | null;
  lifecycleStatus: UserLifecycleStatus;
  isAccountEnabled: boolean;
}): AuthenticatedUser {
  return {
    userId: user.id,
    email: user.email ?? '',
    globalRole: user.globalRole,
    emailVerified: user.emailVerified,
    fullName: user.fullName,
    lifecycleStatus: user.lifecycleStatus,
    isAccountEnabled: user.isAccountEnabled,
  };
}

export function attachAuthenticatedUser(
  req: { user?: AuthenticatedUser; authMethod?: AuthMethod },
  user: AuthenticatedUser,
  authMethod: AuthMethod,
) {
  req.user = user;
  req.authMethod = authMethod;
}

export function assertUserMayAuthenticate(lifecycleStatus: UserLifecycleStatus): {
  ok: boolean;
  message?: string;
} {
  if (lifecycleStatus === 'ARCHIVED') {
    return { ok: false, message: 'Account archived' };
  }
  if (lifecycleStatus === 'ANONYMIZED') {
    return { ok: false, message: 'Account no longer available' };
  }
  if (lifecycleStatus !== 'ACTIVE') {
    return { ok: false, message: 'Account unavailable' };
  }
  return { ok: true };
}
