import type { UserLifecycleStatus, UserOrigin } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

export type AccountDeletionBlockedReason =
  | 'NOT_SELF_REGISTERED'
  | 'INSTANCE_POLICY_DISABLED'
  | 'USER_NOT_ACTIVE'
  | 'NO_PASSWORD'
  | 'USER_NOT_FOUND';

export type AccountDeletionEligibility = {
  canDeleteAccount: boolean;
  accountDeletionBlockedReason: AccountDeletionBlockedReason | null;
};

export async function resolveAccountDeletionEligibility(userId: string): Promise<AccountDeletionEligibility> {
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        origin: true,
        lifecycleStatus: true,
        password: true,
      },
    }),
    prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { allowAccountDeletion: true },
    }),
  ]);

  if (!user) {
    return { canDeleteAccount: false, accountDeletionBlockedReason: 'USER_NOT_FOUND' };
  }

  if (!settings?.allowAccountDeletion) {
    return { canDeleteAccount: false, accountDeletionBlockedReason: 'INSTANCE_POLICY_DISABLED' };
  }

  return eligibilityFromUser(user);
}

export function eligibilityFromUser(user: {
  origin: UserOrigin;
  lifecycleStatus: UserLifecycleStatus;
  password: string | null;
}): AccountDeletionEligibility {
  if (user.origin !== 'SELF_REGISTERED') {
    return { canDeleteAccount: false, accountDeletionBlockedReason: 'NOT_SELF_REGISTERED' };
  }
  if (user.lifecycleStatus !== 'ACTIVE') {
    return { canDeleteAccount: false, accountDeletionBlockedReason: 'USER_NOT_ACTIVE' };
  }
  if (!user.password) {
    return { canDeleteAccount: false, accountDeletionBlockedReason: 'NO_PASSWORD' };
  }
  return { canDeleteAccount: true, accountDeletionBlockedReason: null };
}

export async function assertAccountDeletionAllowed(userId: string): Promise<void> {
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { allowAccountDeletion: true },
  });

  if (!settings?.allowAccountDeletion) {
    const err = new Error('Account deletion is disabled for this instance');
    (err as Error & { statusCode: number; code: string }).statusCode = 403;
    (err as Error & { statusCode: number; code: string }).code = 'ACCOUNT_DELETION_NOT_ALLOWED';
    throw err;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      origin: true,
      lifecycleStatus: true,
      password: true,
    },
  });

  if (!user) {
    const err = new Error('User not found');
    (err as Error & { statusCode: number; code: string }).statusCode = 404;
    (err as Error & { statusCode: number; code: string }).code = 'USER_NOT_FOUND';
    throw err;
  }

  const { canDeleteAccount, accountDeletionBlockedReason } = eligibilityFromUser(user);
  if (!canDeleteAccount) {
    const err = new Error('Account deletion is not allowed');
    (err as Error & { statusCode: number; code: string }).statusCode = 403;
    (err as Error & { statusCode: number; code: string }).code =
      accountDeletionBlockedReason ?? 'ACCOUNT_DELETION_NOT_ALLOWED';
    throw err;
  }
}
