import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { emitPendingDomainEvent } from './domain-event.service.js';
import {
  emitPlatformActivityAttachmentAdded,
  emitPlatformActivityCommented,
  emitPlatformActivityCompleted,
  emitPlatformActivityCreated,
} from '../../platform/events/platform-product-event-emitters.js';

type ActivitySnapshot = {
  activityId: string;
  workspaceId: string;
  key: string;
  summary: string;
  reporterId: string;
  assigneeId: string | null;
};

export async function emitActivityCreated(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & { actorUserId: string },
) {
  await emitPlatformActivityCreated(tx, {
    activityId: input.activityId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
  });
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_CREATED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
    },
  });
}

export async function emitActivityDeleted(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & { actorUserId: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_DELETED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
    },
  });
}

export async function emitActivityAssigned(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & {
    actorUserId: string;
    previousAssigneeId: string | null;
  },
) {
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_ASSIGNED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
      previousAssigneeId: input.previousAssigneeId,
    },
  });
}

export async function emitActivityCommented(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & {
    actorUserId: string;
    commentPreview: string;
    /** Q788.4 — suppress ACTIVITY_COMMENTED for users already receiving USER_MENTIONED. */
    suppressRecipientUserIds?: string[];
  },
) {
  await emitPlatformActivityCommented(tx, {
    activityId: input.activityId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
  });
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_COMMENTED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
      commentPreview: input.commentPreview,
      suppressRecipientUserIds: input.suppressRecipientUserIds ?? [],
    },
  });
}

export async function emitActivityStatusChange(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & {
    actorUserId: string | null;
    fromStatusName: string;
    toStatusName: string;
  },
) {
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_STATUS_CHANGE',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
      fromStatusName: input.fromStatusName,
      toStatusName: input.toStatusName,
    },
  });
}

export async function emitActivityCompleted(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & { actorUserId: string | null },
) {
  await emitPlatformActivityCompleted(tx, {
    activityId: input.activityId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
  });
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_COMPLETED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
    },
  });
}

export async function emitActivityAttachmentAdded(
  tx: Prisma.TransactionClient,
  input: ActivitySnapshot & { actorUserId: string; fileName: string },
) {
  await emitPlatformActivityAttachmentAdded(tx, {
    activityId: input.activityId,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
  });
  return emitPendingDomainEvent(tx, {
    type: 'ACTIVITY_ATTACHMENT_ADDED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    activityId: input.activityId,
    actorUserId: input.actorUserId,
    payload: {
      activityId: input.activityId,
      workspaceId: input.workspaceId,
      key: input.key,
      summary: input.summary,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
      fileName: input.fileName,
      uploaderUserId: input.actorUserId,
    },
  });
}
