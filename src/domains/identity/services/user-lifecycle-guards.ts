import type { GlobalRole, UserLifecycleStatus, UserOrigin } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { UserLifecycleError } from './user-lifecycle.errors.js';

export type LifecycleTargetUser = {
  id: string;
  origin: UserOrigin;
  lifecycleStatus: UserLifecycleStatus;
  globalRole: GlobalRole;
};

export async function loadLifecycleTargetUser(userId: string): Promise<LifecycleTargetUser | null> {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      origin: true,
      lifecycleStatus: true,
      globalRole: true,
    },
  });
}

/** Reject archive/anonymize on bootstrap SYSTEM accounts (product APIs). */
export function assertNotSystemOrigin(user: LifecycleTargetUser, allowSystemBypass = false): void {
  if (allowSystemBypass) return;
  if (user.origin === 'SYSTEM') {
    throw new UserLifecycleError('System accounts cannot be modified through this action', 409, 'SYSTEM_USER_PROTECTED');
  }
}

/** Reject if target is the sole remaining ACTIVE SYSTEM_ADMIN. */
export async function assertNotLastActiveSystemAdmin(user: LifecycleTargetUser): Promise<void> {
  if (user.globalRole !== 'SYSTEM_ADMIN') return;

  const activeSystemAdminCount = await prisma.user.count({
    where: {
      globalRole: 'SYSTEM_ADMIN',
      lifecycleStatus: 'ACTIVE',
    },
  });

  if (activeSystemAdminCount <= 1 && user.lifecycleStatus === 'ACTIVE') {
    throw new UserLifecycleError(
      'Cannot remove the last active System Administrator',
      409,
      'LAST_ACTIVE_SYSTEM_ADMIN',
    );
  }
}

export function assertLifecycleActive(user: LifecycleTargetUser): void {
  if (user.lifecycleStatus !== 'ACTIVE') {
    throw new UserLifecycleError('User is not active', 409, 'USER_NOT_ACTIVE');
  }
}

export function assertLifecycleArchived(user: LifecycleTargetUser): void {
  if (user.lifecycleStatus !== 'ARCHIVED') {
    throw new UserLifecycleError('User is not archived', 409, 'USER_NOT_ARCHIVED');
  }
}

export function assertNotAnonymized(user: LifecycleTargetUser): void {
  if (user.lifecycleStatus === 'ANONYMIZED') {
    throw new UserLifecycleError('User is anonymized', 409, 'USER_ANONYMIZED');
  }
}
