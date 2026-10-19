import prisma from '../../../platform/persistence/prisma.js';
import {
  assertLifecycleArchived,
  assertNotAnonymized,
  loadLifecycleTargetUser,
} from './user-lifecycle-guards.js';
import { UserLifecycleError } from './user-lifecycle.errors.js';

export async function restoreUser(params: { userId: string }): Promise<void> {
  const user = await loadLifecycleTargetUser(params.userId);
  if (!user) {
    throw new UserLifecycleError('User not found', 404, 'USER_NOT_FOUND');
  }

  assertNotAnonymized(user);
  assertLifecycleArchived(user);

  await prisma.user.update({
    where: { id: params.userId },
    data: {
      lifecycleStatus: 'ACTIVE',
      archivedAt: null,
      archivedByUserId: null,
      isAccountEnabled: true,
    },
  });
}
