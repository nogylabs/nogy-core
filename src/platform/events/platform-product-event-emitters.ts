import type { Prisma } from '@prisma/client';
import { publishPlatformEvent } from './platform-event.service.js';
import { PLATFORM_EVENT_TYPES } from './platform-events.catalog.js';

type ActivityCtx = {
  activityId: string;
  workspaceId: string;
  actorUserId: string;
};

export async function emitPlatformActivityCreated(
  tx: Prisma.TransactionClient,
  input: ActivityCtx,
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.ACTIVITY_CREATED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'activity',
    entityId: input.activityId,
    sourceType: 'API',
    source: 'activities.create',
  });
}

export async function emitPlatformActivityCompleted(
  tx: Prisma.TransactionClient,
  input: Omit<ActivityCtx,'actorUserId'> & {actorUserId:string|null},
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMPLETED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'activity',
    entityId: input.activityId,
    sourceType: 'API',
    source: 'activities.complete',
  });
}

export async function emitPlatformActivityUpdated(
  tx: Prisma.TransactionClient,
  input: ActivityCtx & { changedFields: string[] },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.ACTIVITY_UPDATED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'activity',
    entityId: input.activityId,
    sourceType: 'API',
    source: 'activities.update',
    metadata: { changedFields: input.changedFields },
  });
}

export async function emitPlatformActivityCommented(
  tx: Prisma.TransactionClient,
  input: ActivityCtx,
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMMENTED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'activity',
    entityId: input.activityId,
    sourceType: 'API',
    source: 'activities.comment',
  });
}

export async function emitPlatformActivityAttachmentAdded(
  tx: Prisma.TransactionClient,
  input: ActivityCtx,
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.ACTIVITY_ATTACHMENT_ADDED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'activity',
    entityId: input.activityId,
    sourceType: 'API',
    source: 'activities.attachment',
  });
}

export async function emitPlatformWikipageCreated(
  tx: Prisma.TransactionClient,
  input: { pageId: string; workspaceId: string; actorUserId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.WIKIPAGE_CREATED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'wikipage',
    entityId: input.pageId,
    sourceType: 'API',
    source: 'wiki.create',
  });
}

export async function emitPlatformWikipageUpdated(
  tx: Prisma.TransactionClient,
  input: { pageId: string; workspaceId: string; actorUserId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.WIKIPAGE_UPDATED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'wikipage',
    entityId: input.pageId,
    sourceType: 'API',
    source: 'wiki.update',
  });
}

export async function emitPlatformWikipageViewed(
  tx: Prisma.TransactionClient,
  input: { pageId: string; workspaceId: string; actorUserId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.WIKIPAGE_VIEWED,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    entityType: 'wikipage',
    entityId: input.pageId,
    sourceType: 'API',
    source: 'wiki.view',
  });
}

export async function emitPlatformUserLogin(
  tx: Prisma.TransactionClient,
  input: { userId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.USER_LOGIN,
    actorUserId: input.userId,
    sourceType: 'API',
    source: 'auth.login',
  });
}

export async function emitPlatformUserRegistered(
  tx: Prisma.TransactionClient,
  input: { userId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.USER_REGISTERED,
    actorUserId: input.userId,
    sourceType: 'API',
    source: 'auth.register',
  });
}

export async function emitPlatformProfilePhotoUploaded(
  tx: Prisma.TransactionClient,
  input: { userId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.PROFILE_PHOTO_UPLOADED,
    actorUserId: input.userId,
    entityType: 'user',
    entityId: input.userId,
    sourceType: 'API',
    source: 'account.avatar',
  });
}

export async function emitPlatformPatCreated(
  tx: Prisma.TransactionClient,
  input: { userId: string; tokenId: string },
) {
  return publishPlatformEvent(tx, {
    eventType: PLATFORM_EVENT_TYPES.PAT_CREATED,
    actorUserId: input.userId,
    entityType: 'personal_access_token',
    entityId: input.tokenId,
    sourceType: 'API',
    source: 'account.pat',
  });
}
