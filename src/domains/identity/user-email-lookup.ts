import prisma from '../../platform/persistence/prisma.js';

/** Lookup by email (partial unique index — use findFirst, not findUnique). */
export function findUserByEmail(email: string) {
  return prisma.user.findFirst({
    where: { email },
  });
}
