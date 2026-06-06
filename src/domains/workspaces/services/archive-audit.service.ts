import type { Prisma } from '@prisma/client';
import { ActivityEventType } from '@prisma/client';
import { createActivityEvent } from '../../activities/services/activity-events.service.js';

type Tx = Prisma.TransactionClient;

export async function auditActivityArchived(
  tx: Tx,
  args: { activityId: string; actorId: string; key: string; summary: string }
): Promise<void> {
  await createActivityEvent(tx, {
    activityId: args.activityId,
    type: ActivityEventType.ARCHIVED,
    actorId: args.actorId,
    meta: { key: args.key, summary: args.summary },
  });
  await tx.auditLog.create({
    data: {
      actorId: args.actorId,
      action: 'ACTIVITY_ARCHIVED',
      targetType: 'activity',
      targetId: args.activityId,
      data: { key: args.key, summary: args.summary },
    },
  });
}

export async function auditActivityRestored(
  tx: Tx,
  args: { activityId: string; actorId: string; key: string; summary: string }
): Promise<void> {
  await createActivityEvent(tx, {
    activityId: args.activityId,
    type: ActivityEventType.RESTORED,
    actorId: args.actorId,
    meta: { key: args.key, summary: args.summary },
  });
  await tx.auditLog.create({
    data: {
      actorId: args.actorId,
      action: 'ACTIVITY_RESTORED',
      targetType: 'activity',
      targetId: args.activityId,
      data: { key: args.key, summary: args.summary },
    },
  });
}

export async function auditActivityPurged(
  tx: Tx,
  args: { activityId: string; actorId: string; key: string; summary: string }
): Promise<void> {
  await createActivityEvent(tx, {
    activityId: args.activityId,
    type: ActivityEventType.PURGED,
    actorId: args.actorId,
    meta: { key: args.key, summary: args.summary },
  });
  await tx.auditLog.create({
    data: {
      actorId: args.actorId,
      action: 'ACTIVITY_PURGED',
      targetType: 'activity',
      targetId: args.activityId,
      data: { key: args.key, summary: args.summary },
    },
  });
}

export async function auditWikiPageLifecycle(
  tx: Tx,
  action: 'WIKI_PAGE_ARCHIVED' | 'WIKI_PAGE_RESTORED' | 'WIKI_PAGE_PURGED',
  args: { pageId: string; workspaceId: string; actorId: string; title: string }
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: args.actorId,
      action,
      targetType: 'wiki_page',
      targetId: args.pageId,
      data: { workspaceId: args.workspaceId, title: args.title },
    },
  });
}

export async function auditWhiteboardLifecycle(
  tx: Tx,
  action: 'WHITEBOARD_ARCHIVED' | 'WHITEBOARD_RESTORED' | 'WHITEBOARD_PURGED',
  args: { whiteboardId: string; workspaceId: string; actorId: string; title: string }
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: args.actorId,
      action,
      targetType: 'whiteboard',
      targetId: args.whiteboardId,
      data: { workspaceId: args.workspaceId, title: args.title },
    },
  });
}
