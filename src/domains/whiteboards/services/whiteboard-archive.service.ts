import prisma from '../../../platform/persistence/prisma.js';
import { auditWhiteboardLifecycle } from '../../workspaces/services/archive-audit.service.js';
import { assertWorkspaceArchiveMutationAllowed } from '../../activities/services/activity-archive.service.js';

export class WhiteboardArchiveError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400
  ) {
    super(message);
  }
}

async function loadWhiteboard(whiteboardId: string) {
  const row = await prisma.whiteboard.findUnique({
    where: { id: whiteboardId },
    select: {
      id: true,
      workspaceId: true,
      title: true,
      archivedAt: true,
    },
  });
  if (!row) throw new WhiteboardArchiveError('Whiteboard not found', 404);
  return row;
}

export async function archiveWhiteboard(args: {
  whiteboardId: string;
  actorId: string;
}): Promise<void> {
  const row = await loadWhiteboard(args.whiteboardId);
  if (row.archivedAt) throw new WhiteboardArchiveError('Whiteboard is already archived', 409);
  await assertWorkspaceArchiveMutationAllowed(row.workspaceId);

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.whiteboard.update({
      where: { id: row.id },
      data: { archivedAt: now, archivedByUserId: args.actorId },
    });
    await auditWhiteboardLifecycle(tx, 'WHITEBOARD_ARCHIVED', {
      whiteboardId: row.id,
      workspaceId: row.workspaceId,
      actorId: args.actorId,
      title: row.title,
    });
  });
}

export async function restoreWhiteboard(args: {
  whiteboardId: string;
  actorId: string;
}): Promise<void> {
  const row = await loadWhiteboard(args.whiteboardId);
  if (!row.archivedAt) throw new WhiteboardArchiveError('Whiteboard is not archived', 409);
  await assertWorkspaceArchiveMutationAllowed(row.workspaceId);

  await prisma.$transaction(async (tx) => {
    await tx.whiteboard.update({
      where: { id: row.id },
      data: { archivedAt: null, archivedByUserId: null },
    });
    await auditWhiteboardLifecycle(tx, 'WHITEBOARD_RESTORED', {
      whiteboardId: row.id,
      workspaceId: row.workspaceId,
      actorId: args.actorId,
      title: row.title,
    });
  });
}

export async function purgeArchivedWhiteboard(args: {
  whiteboardId: string;
  actorId: string;
}): Promise<void> {
  const row = await loadWhiteboard(args.whiteboardId);
  if (!row.archivedAt) {
    throw new WhiteboardArchiveError('Only archived whiteboards can be permanently deleted', 403);
  }

  await prisma.$transaction(async (tx) => {
    await auditWhiteboardLifecycle(tx, 'WHITEBOARD_PURGED', {
      whiteboardId: row.id,
      workspaceId: row.workspaceId,
      actorId: args.actorId,
      title: row.title,
    });
    await tx.storedFileLink.deleteMany({
      where: { ownerType: 'WHITEBOARD', ownerId: row.id },
    });
    await tx.entityRelationship.deleteMany({
      where: {
        OR: [
          { sourceType: 'WHITEBOARD', sourceId: row.id },
          { targetType: 'WHITEBOARD', targetId: row.id },
        ],
      },
    });
    await tx.whiteboard.delete({ where: { id: row.id } });
  });
}

export async function bulkArchiveWhiteboards(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ archived: number; skipped: number }> {
  let archived = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.whiteboard.findFirst({
        where: {
          id,
          archivedAt: null,
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await archiveWhiteboard({ whiteboardId: id, actorId: args.actorId });
      archived += 1;
    } catch {
      skipped += 1;
    }
  }
  return { archived, skipped };
}

export async function bulkRestoreWhiteboards(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ restored: number; skipped: number }> {
  let restored = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.whiteboard.findFirst({
        where: {
          id,
          archivedAt: { not: null },
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await restoreWhiteboard({ whiteboardId: id, actorId: args.actorId });
      restored += 1;
    } catch {
      skipped += 1;
    }
  }
  return { restored, skipped };
}

export async function bulkPurgeWhiteboards(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ purged: number; skipped: number }> {
  let purged = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.whiteboard.findFirst({
        where: {
          id,
          archivedAt: { not: null },
          ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await purgeArchivedWhiteboard({ whiteboardId: id, actorId: args.actorId });
      purged += 1;
    } catch {
      skipped += 1;
    }
  }
  return { purged, skipped };
}
