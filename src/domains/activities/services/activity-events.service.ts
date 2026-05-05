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

export const createActivityEvent = async (
  db: PrismaLike,
  input: CreateActivityEventInput
) => {
  return db.activityEvent.create({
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
