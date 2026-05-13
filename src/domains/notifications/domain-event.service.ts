import type { DomainEvent, Prisma } from '@prisma/client';

export type EmitPendingDomainEventInput = {
  type: string;
  integrationEventId: string;
  payload: Prisma.InputJsonValue;
  dedupeKey?: string | null;
  workspaceId?: string | null;
  activityId?: string | null;
  boardId?: string | null;
  actorUserId?: string | null;
};

export async function emitPendingDomainEvent(
  tx: Prisma.TransactionClient,
  input: EmitPendingDomainEventInput,
): Promise<DomainEvent> {
  return tx.domainEvent.create({
    data: {
      type: input.type,
      integrationEventId: input.integrationEventId,
      payload: input.payload,
      dedupeKey: input.dedupeKey ?? undefined,
      workspaceId: input.workspaceId ?? undefined,
      activityId: input.activityId ?? undefined,
      boardId: input.boardId ?? undefined,
      actorUserId: input.actorUserId ?? undefined,
      dispatchStatus: 'PENDING',
    },
  });
}
