import type { PlatformEvent, Prisma } from '@prisma/client';
import type { PublishPlatformEventInput } from './platform-event.types.js';

export type PlatformEventSubscriber = (
  tx: Prisma.TransactionClient,
  event: PlatformEvent,
) => Promise<void>;

const subscribers: PlatformEventSubscriber[] = [];

/** Register consumers (e.g. NG-700 ChallengeConsumer) — NG-702 must not import challenge domain. */
export function registerPlatformEventSubscriber(fn: PlatformEventSubscriber): void {
  subscribers.push(fn);
}

/**
 * Append-only PlatformEvent insert (NG-702).
 * Never UPDATE or DELETE PlatformEvent rows in application code.
 */
export async function publishPlatformEvent(
  tx: Prisma.TransactionClient,
  input: PublishPlatformEventInput,
): Promise<PlatformEvent> {
  const event = await tx.platformEvent.create({
    data: {
      eventType: input.eventType,
      actorUserId: input.actorUserId ?? undefined,
      workspaceId: input.workspaceId ?? undefined,
      entityType: input.entityType ?? undefined,
      entityId: input.entityId ?? undefined,
      sourceType: input.sourceType,
      source: input.source,
      dedupeKey: input.dedupeKey ?? undefined,
      metadataJson: input.metadata ?? {},
    },
  });

  for (const sub of subscribers) {
    await sub(tx, event);
  }

  return event;
}
