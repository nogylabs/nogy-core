import { ActivityEventType, Prisma } from '@prisma/client';

type PrismaLike = any;

type CreateActivityEventInput = {
  activityId: string;
  type: ActivityEventType;
  actorId?: string | null;
  fieldKey?: string | null;
  fromValue?: unknown;
  toValue?: unknown;
  meta?: unknown;
};

const toJsonInput = (value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value as Prisma.InputJsonValue;
};

let statusObserver: ((tx: Prisma.TransactionClient, activityId:string, at:Date, prior:unknown)=>Promise<void>) | undefined;
export function observeActivityStatus(observer: NonNullable<typeof statusObserver>) { statusObserver=observer; }

export const createActivityEvent = async (
  db: PrismaLike,
  input: CreateActivityEventInput
) => {
  const row=await db.activityEvent.create({
    data: {
      activityId: input.activityId,
      entityType: 'activity',
      type: input.type,
      actorId: input.actorId || null,
      fieldKey: input.fieldKey || null,
      fromValue: toJsonInput(input.fromValue),
      toValue: toJsonInput(input.toValue),
      meta: toJsonInput(input.meta),
    },
  });
  if(input.type===ActivityEventType.STATUS_CHANGED) await statusObserver?.(db,input.activityId,row.createdAt,input.fromValue);
  return row;
};

/** Bulk insert history rows (scheme remaps / large batches). */
export const createActivityEventsMany = async (
  db: PrismaLike,
  inputs: CreateActivityEventInput[]
) => {
  if (!inputs.length) return { count: 0 };
  const CHUNK = 500;
  let count = 0;
  for (let i = 0; i < inputs.length; i += CHUNK) {
    const slice = inputs.slice(i, i + CHUNK);
    const result = await db.activityEvent.createMany({
      data: slice.map((input) => ({
        activityId: input.activityId,
        entityType: 'activity',
        type: input.type,
        actorId: input.actorId || null,
        fieldKey: input.fieldKey || null,
        fromValue: toJsonInput(input.fromValue),
        toValue: toJsonInput(input.toValue),
        meta: toJsonInput(input.meta),
      })),
    });
    count += result.count;
  }
  for(const input of inputs) if(input.type===ActivityEventType.STATUS_CHANGED) await statusObserver?.(db,input.activityId,new Date(),input.fromValue);
  return { count };
};

export const isDoneStatus = (status?: { category?: string | null } | null) => {
  return status?.category === 'DONE';
};

export const buildCompletionEvents = ({
  activityId,
  actorId,
  previousCompletedAt,
  nextCompletedAt,
}: {
  activityId: string;
  actorId: string | null;
  previousCompletedAt?: Date | null;
  nextCompletedAt?: Date | null;
}) => {
  if (!previousCompletedAt && nextCompletedAt) {
    return [{
      activityId,
      type: ActivityEventType.COMPLETED_SET,
      actorId,
      fieldKey: 'completedAt',
      fromValue: null,
      toValue: nextCompletedAt.toISOString(),
    }];
  }

  if (previousCompletedAt && !nextCompletedAt) {
    return [{
      activityId,
      type: ActivityEventType.COMPLETED_CLEARED,
      actorId,
      fieldKey: 'completedAt',
      fromValue: previousCompletedAt.toISOString(),
      toValue: null,
    }];
  }

  return [];
};
