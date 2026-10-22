import type { ActivityRecencyType, Prisma } from '@prisma/client';

export async function touchActivityRecency(
  tx: Prisma.TransactionClient,
  activityId: string,
  type: ActivityRecencyType,
  at: Date = new Date(),
): Promise<void> {
  await tx.activity.update({
    where: { id: activityId },
    data: { lastActivityAt: at, lastActivityType: type },
  });
}
