import { Prisma, WikiPageEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

type PrismaLike = Prisma.TransactionClient | typeof prisma;

export type CreateWikiPageEventInput = {
  wikiPageId: string;
  type: WikiPageEventType;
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

export const createWikiPageEvent = async (db: PrismaLike, input: CreateWikiPageEventInput) => {
  return db.wikiPageEvent.create({
    data: {
      wikiPageId: input.wikiPageId,
      type: input.type,
      actorId: input.actorId || null,
      fieldKey: input.fieldKey || null,
      fromValue: toJsonInput(input.fromValue),
      toValue: toJsonInput(input.toValue),
      meta: toJsonInput(input.meta),
    },
  });
};

export async function getWikiPageTitlePath(pageId: string | null, wikiSpaceId: string): Promise<string> {
  if (!pageId) return 'Wiki Home';

  const segments: string[] = [];
  let currentId: string | null = pageId;
  const seen = new Set<string>();

  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const row: { title: string; parentPageId: string | null } | null = await prisma.wikiPage.findFirst({
      where: { id: currentId, wikiSpaceId },
      select: { title: true, parentPageId: true },
    });
    if (!row) break;
    segments.unshift(row.title);
    currentId = row.parentPageId;
  }

  return segments.length > 0 ? segments.join(' / ') : 'Wiki Home';
}

type Actor = {
  id: string;
  email: string | null;
  fullName: string | null;
} | null;

type WikiPageEventRecord = {
  id: string;
  type: WikiPageEventType;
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
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return String(record.label || record.key || record.name || record.title || fallback);
  }
  return fallback;
};

const renderEvent = (event: WikiPageEventRecord) => {
  const actor = actorName(event.actor);
  const meta = (event.meta && typeof event.meta === 'object' ? event.meta : {}) as Record<string, unknown>;

  switch (event.type) {
    case WikiPageEventType.PAGE_CREATED:
      return `${actor} created this page`;
    case WikiPageEventType.PAGE_UPDATED:
      return `${actor} updated page content`;
    case WikiPageEventType.PAGE_RENAMED:
      return `${actor} renamed this page from ${objectLabel(event.fromValue)} to ${objectLabel(event.toValue)}`;
    case WikiPageEventType.PARENT_CHANGED:
      return `${actor} changed parent from ${objectLabel(event.fromValue, 'Wiki Home')} to ${objectLabel(event.toValue, 'Wiki Home')}`;
    case WikiPageEventType.LINK_ADDED:
      return `${actor} linked activity ${objectLabel(meta.activityKey || meta.sourceId, 'activity')}`;
    case WikiPageEventType.LINK_REMOVED:
      return `${actor} removed link to activity ${objectLabel(meta.activityKey || meta.sourceId, 'activity')}`;
    default:
      return `${actor} updated this page`;
  }
};

export const getWikiPageHistory = async ({
  wikiPageId,
  cursor,
  limit,
}: {
  wikiPageId: string;
  cursor?: string;
  limit: number;
}) => {
  const boundedLimit = Math.min(Math.max(limit, 1), 50);

  const events = await prisma.wikiPageEvent.findMany({
    where: { wikiPageId },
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
