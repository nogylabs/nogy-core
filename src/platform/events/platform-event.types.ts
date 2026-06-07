import type { Prisma } from '@prisma/client';

export type PublishPlatformEventInput = {
  eventType: string;
  actorUserId?: string | null;
  workspaceId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  sourceType: string;
  source: string;
  dedupeKey?: string | null;
  metadata?: Prisma.InputJsonValue;
};
