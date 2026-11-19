import prisma from '../../../platform/persistence/prisma.js';
import { formatDeletedUserDisplayName } from './user-lifecycle.constants.js';
import {
  assertNotLastActiveSystemAdmin,
  assertNotSystemOrigin,
  loadLifecycleTargetUser,
  type LifecycleTargetUser,
} from './user-lifecycle-guards.js';
import { UserLifecycleError } from './user-lifecycle.errors.js';
import { removeUserAvatarLinks } from './remove-user-avatar-links.service.js';
import { revokeUserSessions } from './revoke-user-sessions.service.js';
import { releaseUserDirectoryAccounts } from './release-user-directory-accounts.service.js';

function assertAnonymizeEligible(user: LifecycleTargetUser): void {
  if (user.lifecycleStatus === 'ANONYMIZED') {
    throw new UserLifecycleError('User is already anonymized', 409, 'USER_ALREADY_ANONYMIZED');
  }
  if (user.lifecycleStatus !== 'ACTIVE' && user.lifecycleStatus !== 'ARCHIVED') {
    throw new UserLifecycleError('User cannot be anonymized', 409, 'USER_NOT_ANONYMIZABLE');
  }
}

export async function anonymizeUser(params: {
  userId: string;
  actorUserId: string;
  allowSystemBypass?: boolean;
}): Promise<void> {
  const user = await loadLifecycleTargetUser(params.userId);
  if (!user) {
    throw new UserLifecycleError('User not found', 404, 'USER_NOT_FOUND');
  }

  assertAnonymizeEligible(user);
  assertNotSystemOrigin(user, params.allowSystemBypass);
  await assertNotLastActiveSystemAdmin(user);

  const now = new Date();
  await prisma.user.update({
    where: { id: params.userId },
    data: {
      fullName: formatDeletedUserDisplayName(params.userId),
      email: null,
      password: null,
      lifecycleStatus: 'ANONYMIZED',
      anonymizedAt: now,
      anonymizedByUserId: params.actorUserId,
      isAccountEnabled: false,
    },
  });

  await releaseUserDirectoryAccounts(params.userId);
  await removeUserAvatarLinks(params.userId);
  await revokeUserSessions(params.userId);
}
