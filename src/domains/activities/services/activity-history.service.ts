import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

type Actor = {
  id: string;
  email: string | null;
  fullName: string | null;
} | null;

type ActivityEventRecord = {
  id: string;
  type: ActivityEventType;
  actor: Actor;
  fieldKey: string | null;
  fromValue: unknown;
  toValue: unknown;
  meta: unknown;
  createdAt: Date;
};

const actorName = (actor: Actor) => actor?.fullName || actor?.email || 'Someone';

const objectLabel = (value: unknown, fallback = 'empty'): string => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((entry) => objectLabel(entry)).join(', ');
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return String(record.name || record.label || record.key || record.id || fallback);
  }
  return fallback;
};

const renderEvent = (event: ActivityEventRecord) => {
  const actor = actorName(event.actor);

  switch (event.type) {
    case ActivityEventType.CREATED:
      return `${actor} created this activity`;
    case ActivityEventType.STATUS_CHANGED:
      return `${actor} moved this from ${objectLabel(event.fromValue)} to ${objectLabel(event.toValue)}`;
    case ActivityEventType.ASSIGNEE_CHANGED:
      return `${actor} changed assignee from ${objectLabel(event.fromValue, 'Unassigned')} to ${objectLabel(event.toValue, 'Unassigned')}`;
    case ActivityEventType.FIELD_CHANGED:
      return `${actor} changed ${event.fieldKey || 'a field'} from ${objectLabel(event.fromValue)} to ${objectLabel(event.toValue)}`;
    case ActivityEventType.COMPLETED_SET:
      return `${actor} marked this activity completed`;
    case ActivityEventType.COMPLETED_CLEARED:
      return `${actor} reopened this activity`;
    default:
      return `${actor} updated this activity`;
  }
};

export const getActivityHistory = async ({
  activityId,
  cursor,
  limit,
}: {
  activityId: string;
  cursor?: string;
  limit: number;
}) => {
  const boundedLimit = Math.min(Math.max(limit, 1), 50);

  const events = await prisma.activityEvent.findMany({
    where: { activityId },
    orderBy: { createdAt: 'desc' },
    take: boundedLimit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: {
      actor: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
    },
  });

  const page = events.slice(0, boundedLimit);
  const next = events.length > boundedLimit ? events[boundedLimit] : null;

  return {
    items: page.map((event) => ({
      id: event.id,
      type: event.type,
      actor: event.actor,
      fieldKey: event.fieldKey,
      fromValue: event.fromValue,
      toValue: event.toValue,
      meta: event.meta,
      message: renderEvent(event),
      createdAt: event.createdAt,
    })),
    nextCursor: next?.id || null,
  };
};

export const getActivityStatusHistory = async (activityId: string) => {
  const events = await prisma.activityEvent.findMany({
    where: {
      activityId,
      type: {
        in: [ActivityEventType.CREATED, ActivityEventType.STATUS_CHANGED],
      },
    },
    orderBy: { createdAt: 'asc' },
    include: {
      actor: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
    },
  });

  return events.map((event, index) => {
    const nextEvent = events[index + 1];
    const enteredAt = event.createdAt;
    const exitedAt = nextEvent?.createdAt || null;

    return {
      id: event.id,
      status: event.toValue,
      actor: event.actor,
      enteredAt,
      exitedAt,
      durationMs: (exitedAt || new Date()).getTime() - enteredAt.getTime(),
    };
  });
};
