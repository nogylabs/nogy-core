import type { ActivityTrackingMode, Prisma } from '@prisma/client';
import prisma from '../../../../platform/persistence/prisma.js';

export class WorkSessionError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WorkSessionError';
    this.statusCode = statusCode;
  }
}

type Tx = Prisma.TransactionClient;

export async function getOpenSession(activityId: string, tx: Tx | typeof prisma = prisma) {
  return tx.workSession.findFirst({
    where: { activityId, endedAt: null },
    orderBy: { startedAt: 'desc' },
  });
}

export async function openSessionIfNeeded(args: {
  activityId: string;
  trackingMode: ActivityTrackingMode;
  at?: Date;
  tx?: Tx;
}): Promise<void> {
  if (args.trackingMode !== 'AUTOMATIC') return;
  const db = args.tx ?? prisma;
  const open = await getOpenSession(args.activityId, db);
  if (open) return;
  const latestRevision = await db.workingCalendarRevision.findFirst({
    orderBy: [{ versionNumber: 'desc' }],
    select: { id: true },
  });
  await db.workSession.create({
    data: {
      activityId: args.activityId,
      startedAt: args.at ?? new Date(),
      calendarRevisionId: latestRevision?.id ?? null,
    },
  });
}

export async function closeOpenSession(args: {
  activityId: string;
  at?: Date;
  tx?: Tx;
}): Promise<void> {
  const db = args.tx ?? prisma;
  const open = await getOpenSession(args.activityId, db);
  if (!open) return;
  await db.workSession.update({
    where: { id: open.id },
    data: { endedAt: args.at ?? new Date() },
  });
}

/** Status-category session boundary: enter IN_PROGRESS opens; leave closes. */
export async function syncSessionsOnStatusChange(args: {
  activityId: string;
  trackingMode: ActivityTrackingMode;
  fromCategory: string | null | undefined;
  toCategory: string | null | undefined;
  at?: Date;
  tx?: Tx;
}): Promise<void> {
  const from = String(args.fromCategory || '').toUpperCase();
  const to = String(args.toCategory || '').toUpperCase();
  const entering = to === 'IN_PROGRESS' && from !== 'IN_PROGRESS';
  const leaving = from === 'IN_PROGRESS' && to !== 'IN_PROGRESS';
  if (leaving) await closeOpenSession({ activityId: args.activityId, at: args.at, tx: args.tx });
  if (entering) {
    await openSessionIfNeeded({
      activityId: args.activityId,
      trackingMode: args.trackingMode,
      at: args.at,
      tx: args.tx,
    });
  }
}

export async function checkpointSession(args: {
  sessionId: string;
  through: Date;
  expectedVersion?: number;
  tx?: Tx;
}) {
  const db = args.tx ?? prisma;
  const session = await db.workSession.findUnique({ where: { id: args.sessionId } });
  if (!session) throw new WorkSessionError('Session not found', 404);
  if (args.expectedVersion != null && session.version !== args.expectedVersion) {
    throw new WorkSessionError('Session version conflict', 409);
  }
  const nextThrough =
    !session.reviewedThrough || args.through > session.reviewedThrough
      ? args.through
      : session.reviewedThrough;
  return db.workSession.update({
    where: { id: session.id },
    data: { reviewedThrough: nextThrough, version: { increment: 1 } },
  });
}
