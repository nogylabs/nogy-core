import type { Prisma, TimeEntrySource } from '@prisma/client';
import prisma from '../../../../platform/persistence/prisma.js';
import { checkpointSession } from './work-session.service.js';
import { recomputeActivitySpentCaches } from './spent-aggregate.service.js';

export class TimeEntryError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'TimeEntryError';
    this.statusCode = statusCode;
  }
}

function assertMinutes(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new TimeEntryError('Each worklog day must be between 1 and 1440 minutes');
  }
}

function assertStartMinute(startMinute: number | null | undefined) {
  if (startMinute == null) return;
  if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute > 1439) {
    throw new TimeEntryError('startMinute must be between 0 and 1439');
  }
}

function parseWorkDate(ymd: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new TimeEntryError('workDate must be YYYY-MM-DD');
  return new Date(`${ymd}T00:00:00.000Z`);
}

export async function listWorklogs(args: {
  activityId: string;
  limit: number;
  cursor?: string | null;
}) {
  const limit = Math.min(Math.max(args.limit || 3, 1), 50);
  const rows = await prisma.timeEntry.findMany({
    where: {
      activityId: args.activityId,
      deletedAt: null,
      ...(args.cursor ? { createdAt: { lt: new Date(args.cursor) } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      author: { select: { id: true, fullName: true, email: true } },
      actor: { select: { id: true, fullName: true, email: true } },
    },
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? items[items.length - 1]?.createdAt.toISOString() : null;
  return { items, nextCursor, hasMore };
}

export async function createManualWorklogs(args: {
  activityId: string;
  authorUserId: string;
  actorUserId: string;
  description?: string | null;
  days: Array<{ workDate: string; minutes: number; startMinute?: number | null }>;
}) {
  if (!args.days?.length) throw new TimeEntryError('At least one day with minutes is required');
  const data = args.days
    .filter((d) => d.minutes > 0)
    .map((d) => {
      assertMinutes(d.minutes);
      assertStartMinute(d.startMinute);
      return {
        activityId: args.activityId,
        authorUserId: args.authorUserId,
        actorUserId: args.actorUserId,
        workDate: parseWorkDate(d.workDate),
        minutes: d.minutes,
        startMinute: d.startMinute ?? null,
        source: 'MANUAL' as TimeEntrySource,
        description: args.description ?? null,
      };
    });
  if (!data.length) throw new TimeEntryError('At least one day with minutes is required');

  const created = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const row of data) {
      rows.push(await tx.timeEntry.create({ data: row }));
    }
    await recomputeActivitySpentCaches(args.activityId, tx);
    return rows;
  });
  return created;
}

export async function updateWorklog(args: {
  entryId: string;
  activityId: string;
  minutes?: number;
  description?: string | null;
  startMinute?: number | null;
  expectedVersion: number;
}) {
  const existing = await prisma.timeEntry.findFirst({
    where: { id: args.entryId, activityId: args.activityId, deletedAt: null },
  });
  if (!existing) throw new TimeEntryError('Worklog not found', 404);
  if (existing.version !== args.expectedVersion) throw new TimeEntryError('Version conflict', 409);
  if (args.minutes != null) assertMinutes(args.minutes);
  if (args.startMinute !== undefined) assertStartMinute(args.startMinute);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.timeEntry.update({
      where: { id: existing.id },
      data: {
        ...(args.minutes != null ? { minutes: args.minutes } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.startMinute !== undefined ? { startMinute: args.startMinute } : {}),
        version: { increment: 1 },
      },
    });
    await recomputeActivitySpentCaches(args.activityId, tx);
    return updated;
  });
}

export async function softDeleteWorklog(args: {
  entryId: string;
  activityId: string;
  expectedVersion: number;
}) {
  const existing = await prisma.timeEntry.findFirst({
    where: { id: args.entryId, activityId: args.activityId, deletedAt: null },
  });
  if (!existing) throw new TimeEntryError('Worklog not found', 404);
  if (existing.version !== args.expectedVersion) throw new TimeEntryError('Version conflict', 409);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.timeEntry.update({
      where: { id: existing.id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    await recomputeActivitySpentCaches(args.activityId, tx);
    return updated;
  });
}

export async function confirmSessionSuggestions(args: {
  activityId: string;
  actorUserId: string;
  authorUserId: string;
  sessionId?: string | null;
  days: Array<{ workDate: string; minutes: number }>;
  checkpointThrough: Date;
  keepSessionOpen: boolean;
}) {
  const openOrTarget = args.sessionId
    ? await prisma.workSession.findFirst({ where: { id: args.sessionId, activityId: args.activityId } })
    : await prisma.workSession.findFirst({
        where: { activityId: args.activityId },
        orderBy: { startedAt: 'desc' },
      });
  if (!openOrTarget) throw new TimeEntryError('No session to confirm', 404);

  // Idempotent: skip days fully covered if already reviewed through >= checkpoint and no new days
  const reviewed = openOrTarget.reviewedThrough;
  if (reviewed && args.checkpointThrough <= reviewed && (!args.days || args.days.length === 0)) {
    return { idempotent: true, entries: [] as Awaited<ReturnType<typeof prisma.timeEntry.create>>[] };
  }

  const days = (args.days || []).filter((d) => d.minutes > 0);
  for (const d of days) assertMinutes(d.minutes);

  return prisma.$transaction(async (tx) => {
    const entries = [];
    for (const d of days) {
      entries.push(
        await tx.timeEntry.create({
          data: {
            activityId: args.activityId,
            authorUserId: args.authorUserId,
            actorUserId: args.actorUserId,
            workDate: parseWorkDate(d.workDate),
            minutes: d.minutes,
            source: 'AUTO_CONFIRMED',
            sessionId: openOrTarget.id,
          },
        }),
      );
    }
    await checkpointSession({
      sessionId: openOrTarget.id,
      through: args.checkpointThrough,
      tx,
    });
    if (!args.keepSessionOpen && !openOrTarget.endedAt) {
      await tx.workSession.update({
        where: { id: openOrTarget.id },
        data: { endedAt: args.checkpointThrough },
      });
    }
    await recomputeActivitySpentCaches(args.activityId, tx);
    return { idempotent: false, entries };
  });
}
