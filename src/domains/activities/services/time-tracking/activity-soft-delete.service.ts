import prisma from '../../../../platform/persistence/prisma.js';
import { closeOpenSession } from './work-session.service.js';
import { recomputeActivitySpentCaches } from './spent-aggregate.service.js';

export class SoftDeleteError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'SoftDeleteError';
    this.statusCode = statusCode;
  }
}

export async function softDeleteActivity(args: { activityId: string; actorId: string }) {
  const row = await prisma.activity.findUnique({
    where: { id: args.activityId },
    select: { id: true, workspaceId: true, deletedAt: true, parentId: true },
  });
  if (!row) throw new SoftDeleteError('Activity not found', 404);
  if (row.deletedAt) throw new SoftDeleteError('Activity is already deleted', 409);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.activity.update({
      where: { id: row.id },
      data: { deletedAt: now },
    });
    await closeOpenSession({ activityId: row.id, at: now, tx });
  });

  if (row.parentId) {
    await recomputeActivitySpentCaches(row.parentId).catch(() => undefined);
  }
}

export async function restoreSoftDeletedActivity(args: { activityId: string }) {
  const row = await prisma.activity.findUnique({
    where: { id: args.activityId },
    select: {
      id: true,
      deletedAt: true,
      parentId: true,
      trackingMode: true,
      currentStatus: { select: { category: true } },
    },
  });
  if (!row) throw new SoftDeleteError('Activity not found', 404);
  if (!row.deletedAt) throw new SoftDeleteError('Activity is not deleted', 409);

  await prisma.activity.update({
    where: { id: row.id },
    data: { deletedAt: null },
  });

  if (row.currentStatus.category === 'IN_PROGRESS' && row.trackingMode === 'AUTOMATIC') {
    const { openSessionIfNeeded } = await import('./work-session.service.js');
    await openSessionIfNeeded({ activityId: row.id, trackingMode: row.trackingMode });
  }

  if (row.parentId) {
    await recomputeActivitySpentCaches(row.parentId).catch(() => undefined);
  }
  await recomputeActivitySpentCaches(row.id).catch(() => undefined);
}
