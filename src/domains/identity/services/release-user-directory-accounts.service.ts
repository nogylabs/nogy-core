import prisma from '../../../platform/persistence/prisma.js';

/** Free `(directoryId, username)` unique slots when a user is anonymized so email can be re-registered. */
export async function releaseUserDirectoryAccounts(userId: string): Promise<void> {
  const accounts = await prisma.userDirectoryAccount.findMany({
    where: { userId },
    select: { id: true },
  });

  for (const account of accounts) {
    await prisma.userDirectoryAccount.update({
      where: { id: account.id },
      data: {
        isActive: false,
        username: `released-${account.id}`,
      },
    });
  }
}
