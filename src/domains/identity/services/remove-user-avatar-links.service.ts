import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { unlinkStoredFileLink } from '../../../platform/storage/stored-file.service.js';

/**
 * Remove AVATAR links only; StoredFile rows are soft-deleted only when no links remain (NG-708).
 */
export async function removeUserAvatarLinks(userId: string): Promise<void> {
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.USER,
      ownerId: userId,
      kind: StoredFileKind.AVATAR,
    },
    select: { id: true },
  });

  for (const link of links) {
    await unlinkStoredFileLink(link.id);
  }
}
