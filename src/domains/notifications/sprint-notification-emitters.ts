import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { emitPendingDomainEvent } from './domain-event.service.js';

type SprintContext = {
  sprintId: string;
  boardId: string;
  workspaceId: string;
  sprintName: string;
  actorUserId: string;
};

export async function emitSprintStarted(tx: Prisma.TransactionClient, input: SprintContext) {
  return emitPendingDomainEvent(tx, {
    type: 'SPRINT_STARTED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    boardId: input.boardId,
    actorUserId: input.actorUserId,
    payload: {
      sprintId: input.sprintId,
      boardId: input.boardId,
      workspaceId: input.workspaceId,
      sprintName: input.sprintName,
    },
  });
}

export async function emitSprintCompleted(tx: Prisma.TransactionClient, input: SprintContext) {
  return emitPendingDomainEvent(tx, {
    type: 'SPRINT_COMPLETED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    boardId: input.boardId,
    actorUserId: input.actorUserId,
    payload: {
      sprintId: input.sprintId,
      boardId: input.boardId,
      workspaceId: input.workspaceId,
      sprintName: input.sprintName,
    },
  });
}

export async function emitActivityAddedToSprint(
  tx: Prisma.TransactionClient,
  input: SprintContext & { activityId: string; activityKey: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    boardId: input.boardId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      sprintId: input.sprintId,
      boardId: input.boardId,
      workspaceId: input.workspaceId,
      sprintName: input.sprintName,
      activityId: input.activityId,
      activityKey: input.activityKey,
    },
  });
}

export async function emitActivityRemovedFromSprint(
  tx: Prisma.TransactionClient,
  input: SprintContext & { activityId: string; activityKey: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    boardId: input.boardId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      sprintId: input.sprintId,
      boardId: input.boardId,
      workspaceId: input.workspaceId,
      sprintName: input.sprintName,
      activityId: input.activityId,
      activityKey: input.activityKey,
    },
  });
}
