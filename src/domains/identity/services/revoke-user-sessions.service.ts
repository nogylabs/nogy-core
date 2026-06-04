import prisma from '../../../platform/persistence/prisma.js';

/** Revoke PATs and invalidate password tokens for a user (NG-708). */
export async function revokeUserSessions(userId: string): Promise<void> {
  const now = new Date();
  await prisma.$transaction([
    prisma.personalAccessToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.passwordToken.updateMany({
      where: { userId, used: false },
      data: { used: true },
    }),
  ]);
}
