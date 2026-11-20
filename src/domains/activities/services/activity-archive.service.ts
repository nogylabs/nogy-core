import prisma from '../../../platform/persistence/prisma.js';
import {
  auditActivityArchived,
  auditActivityPurged,
  auditActivityRestored,
} from '../../workspaces/services/archive-audit.service.js';
import { clearActivitySearchExcerpt } from '../../search/services/search-document.service.js';
import { collectActiveActivitySubtreeIds } from './activity-archive-subtree.js';

export class ActivityArchiveError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400
  ) {
    super(message);
  }
}

export async function assertWorkspaceArchiveMutationAllowed(workspaceId: string): Promise<void> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { lifecycleStatus: true },
  });
  if (ws?.lifecycleStatus === 'ARCHIVED') {
    throw new ActivityArchiveError('Workspace is archived — mutations are read-only', 403);
  }
}

export async function archiveActivity(args: {
  activityId: string;
  actorId: string;
  /** When false, archive parent only (active children unchanged). Default true. */
  includeChildren?: boolean;
}): Promise<void> {
  const row = await prisma.activity.findUnique({
    where: { id: args.activityId },
    select: { id: true, workspaceId: true, key: true, summary: true, archivedAt: true },
  });
  if (!row) throw new ActivityArchiveError('Activity not found', 404);
  if (row.archivedAt) throw new ActivityArchiveError('Activity is already archived', 409);
  await assertWorkspaceArchiveMutationAllowed(row.workspaceId);

  const includeChildren = args.includeChildren !== false;
  const subtreeIds = includeChildren
    ? await collectActiveActivitySubtreeIds(row.id, row.workspaceId)
    : [row.id];
  const now = new Date();

  const { closeOpenSession } = await import('./time-tracking/work-session.service.js');

  await prisma.$transaction(async (tx) => {
    await tx.activity.updateMany({
      where: { id: { in: subtreeIds }, archivedAt: null },
      data: { archivedAt: now, archivedByUserId: args.actorId },
    });
    for (const id of subtreeIds) {
      await closeOpenSession({ activityId: id, at: now, tx });
    }
    await auditActivityArchived(tx, {
      activityId: row.id,
      actorId: args.actorId,
      key: row.key,
      summary: row.summary,
    });
  });

  await Promise.all(
    subtreeIds.map((id) => clearActivitySearchExcerpt(id).catch(() => undefined)),
  );
}

export async function restoreActivity(args: {
  activityId: string;
  actorId: string;
}): Promise<void> {
  const row = await prisma.activity.findUnique({
    where: { id: args.activityId },
    select: {
      id: true,
      workspaceId: true,
      key: true,
      summary: true,
      archivedAt: true,
      trackingMode: true,
      currentStatus: { select: { category: true } },
    },
  });
  if (!row) throw new ActivityArchiveError('Activity not found', 404);
  if (!row.archivedAt) throw new ActivityArchiveError('Activity is not archived', 409);
  await assertWorkspaceArchiveMutationAllowed(row.workspaceId);

  const { openSessionIfNeeded } = await import('./time-tracking/work-session.service.js');

  await prisma.$transaction(async (tx) => {
    await tx.activity.update({
      where: { id: row.id },
      data: { archivedAt: null, archivedByUserId: null },
    });
    await auditActivityRestored(tx, {
      activityId: row.id,
      actorId: args.actorId,
      key: row.key,
      summary: row.summary,
    });
    if (
      String(row.currentStatus?.category || '').toUpperCase() === 'IN_PROGRESS' &&
      row.trackingMode === 'AUTOMATIC'
    ) {
      await openSessionIfNeeded({
        activityId: row.id,
        trackingMode: row.trackingMode,
        tx,
      });
    }
  });
}

export async function purgeArchivedActivity(args: {
  activityId: string;
  actorId: string;
}): Promise<void> {
  const row = await prisma.activity.findUnique({
    where: { id: args.activityId },
    select: {
      id: true,
      workspaceId: true,
      key: true,
      summary: true,
      archivedAt: true,
      reporterId: true,
      assigneeId: true,
    },
  });
  if (!row) throw new ActivityArchiveError('Activity not found', 404);
  if (!row.archivedAt) throw new ActivityArchiveError('Only archived activities can be permanently deleted', 403);

  const childCount = await prisma.activity.count({ where: { parentId: row.id, archivedAt: null } });
  if (childCount > 0) {
    throw new ActivityArchiveError('Activity has active child activities and cannot be purged', 409);
  }

  await prisma.$transaction(async (tx) => {
    await auditActivityPurged(tx, {
      activityId: row.id,
      actorId: args.actorId,
      key: row.key,
      summary: row.summary,
    });
    await tx.storedFileLink.deleteMany({
      where: { ownerType: 'ACTIVITY', ownerId: row.id, kind: 'ATTACHMENT' },
    });
    await tx.entityRelationship.deleteMany({
      where: {
        OR: [
          { sourceType: 'ACTIVITY', sourceId: row.id },
          { targetType: 'ACTIVITY', targetId: row.id },
        ],
      },
    });
    await tx.activity.delete({ where: { id: row.id } });
  });
  await clearActivitySearchExcerpt(row.id).catch(() => undefined);
}

export async function bulkArchiveActivities(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
  /** When false, archive each selected root only (no child cascade). Default true. */
  includeChildren?: boolean;
}): Promise<{ archived: number; skipped: number }> {
  const includeChildren = args.includeChildren !== false;
  let archived = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.activity.findFirst({
        where: {
          id,
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
          archivedAt: null,
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await archiveActivity({ activityId: id, actorId: args.actorId, includeChildren });
      archived += 1;
    } catch {
      skipped += 1;
    }
  }
  return { archived, skipped };
}

export async function bulkRestoreActivities(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ restored: number; skipped: number }> {
  let restored = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.activity.findFirst({
        where: {
          id,
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
          archivedAt: { not: null },
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await restoreActivity({ activityId: id, actorId: args.actorId });
      restored += 1;
    } catch {
      skipped += 1;
    }
  }
  return { restored, skipped };
}

export async function bulkPurgeActivities(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ purged: number; skipped: number }> {
  let purged = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.activity.findFirst({
        where: {
          id,
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
          archivedAt: { not: null },
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await purgeArchivedActivity({ activityId: id, actorId: args.actorId });
      purged += 1;
    } catch {
      skipped += 1;
    }
  }
  return { purged, skipped };
}
