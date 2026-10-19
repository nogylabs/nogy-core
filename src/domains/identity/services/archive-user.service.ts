import prisma from '../../../platform/persistence/prisma.js';
import {
  assertLifecycleActive,
  assertNotAnonymized,
  assertNotLastActiveSystemAdmin,
  assertNotSystemOrigin,
  loadLifecycleTargetUser,
} from './user-lifecycle-guards.js';
import { UserLifecycleError } from './user-lifecycle.errors.js';
import { revokeUserSessions } from './revoke-user-sessions.service.js';

export async function archiveUser(params: {
  userId: string;
  actorUserId: string;
  allowSystemBypass?: boolean;
}): Promise<void> {
  const user = await loadLifecycleTargetUser(params.userId);
  if (!user) {
    throw new UserLifecycleError('User not found', 404, 'USER_NOT_FOUND');
  }

  assertNotAnonymized(user);
  assertLifecycleActive(user);
  assertNotSystemOrigin(user, params.allowSystemBypass);
  await assertNotLastActiveSystemAdmin(user);

  const now = new Date();
  await prisma.user.update({
    where: { id: params.userId },
    data: {
      lifecycleStatus: 'ARCHIVED',
      archivedAt: now,
      archivedByUserId: params.actorUserId,
      isAccountEnabled: false,
    },
  });

  await revokeUserSessions(params.userId);
}
