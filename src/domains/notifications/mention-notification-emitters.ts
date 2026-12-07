import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { emitPendingDomainEvent } from './domain-event.service.js';

export type MentionSourceKind = 'ACTIVITY' | 'ACTIVITY_COMMENT' | 'WIKI_PAGE';

export type UserMentionedEmitInput = {
  sourceKind: MentionSourceKind;
  sourceId: string;
  workspaceId: string;
  parentActivityId?: string | null;
  actorUserId: string;
  recipientUserId: string;
  mutationId: string;
  episodeId: string;
  occurrenceId: string;
  actionId?: string | null;
};

export type TagActivityReferenceEmitInput = {
  sourceKind: MentionSourceKind;
  sourceId: string;
  workspaceId: string;
  parentActivityId?: string | null;
  actorUserId: string;
  targetActivityId: string;
  mutationId: string;
  occurrenceId: string;
};

export async function emitUserMentioned(
  tx: Prisma.TransactionClient,
  input: UserMentionedEmitInput,
) {
  return emitPendingDomainEvent(tx, {
    type: 'USER_MENTIONED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.parentActivityId ?? (input.sourceKind === 'ACTIVITY' ? input.sourceId : null),
    actorUserId: input.actorUserId,
    dedupeKey: `um:${input.sourceKind}:${input.sourceId}:${input.recipientUserId}:${input.episodeId}`,
    payload: {
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      workspaceId: input.workspaceId,
      parentActivityId: input.parentActivityId ?? null,
      actorUserId: input.actorUserId,
      recipientUserId: input.recipientUserId,
      mutationId: input.mutationId,
      episodeId: input.episodeId,
      occurrenceId: input.occurrenceId,
      actionId: input.actionId ?? null,
      eventTimestamp: new Date().toISOString(),
    },
  });
}

export async function emitTagActivityReference(
  tx: Prisma.TransactionClient,
  input: TagActivityReferenceEmitInput,
) {
  return emitPendingDomainEvent(tx, {
    type: 'TAG_ACTIVITY_REFERENCE',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.parentActivityId ?? (input.sourceKind === 'ACTIVITY' ? input.sourceId : null),
    actorUserId: input.actorUserId,
    dedupeKey: `tar:${input.sourceKind}:${input.sourceId}:${input.targetActivityId}:${input.mutationId}`,
    payload: {
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      workspaceId: input.workspaceId,
      parentActivityId: input.parentActivityId ?? null,
      actorUserId: input.actorUserId,
      targetActivityId: input.targetActivityId,
      mutationId: input.mutationId,
      occurrenceId: input.occurrenceId,
      eventTimestamp: new Date().toISOString(),
    },
  });
}
