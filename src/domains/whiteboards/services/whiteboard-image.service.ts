import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import type { Response } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createStoredFile,
  linkStoredFile,
  unlinkStoredFileByLinkTarget,
} from '../../../platform/storage/stored-file.service.js';
import { getStorageAdapter } from '../../../platform/storage/storage.service.js';
import { assertWhiteboardEdit, assertWhiteboardView, type WhiteboardActor } from '../whiteboard-authz.js';
import { WhiteboardNotFoundError } from './whiteboard.service.js';
import { envNogy } from '../../../platform/env/nogy-env.js';

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function getWhiteboardMaxUploadBytes(): number {
  const raw = envNogy(process.env, 'UPLOAD_MAX_BYTES');
  const parsed = raw ? Number(raw) : 15 * 1024 * 1024;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15 * 1024 * 1024;
}

function assertImageMime(mimeType: string): void {
  const m = (mimeType || 'application/octet-stream').toLowerCase();
  if (!IMAGE_MIME.has(m)) {
    throw new Error('Only image files are allowed');
  }
}

async function loadWhiteboard(workspaceId: string, whiteboardId: string) {
  const row = await prisma.whiteboard.findFirst({
    where: { id: whiteboardId, workspaceId, archivedAt: null },
    select: { id: true },
  });
  if (!row) throw new WhiteboardNotFoundError();
  return row;
}

export type WhiteboardAttachmentUploadResult = {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
};

export async function uploadWhiteboardAttachment(args: {
  workspaceId: string;
  whiteboardId: string;
  actor: WhiteboardActor;
  file: Express.Multer.File;
}): Promise<WhiteboardAttachmentUploadResult> {
  await assertWhiteboardEdit(args.actor, args.workspaceId);
  await loadWhiteboard(args.workspaceId, args.whiteboardId);

  const maxBytes = getWhiteboardMaxUploadBytes();
  if (args.file.size > maxBytes) {
    throw new Error(`File exceeds ${maxBytes} byte limit`);
  }
  assertImageMime(args.file.mimetype);

  const { id: fileId } = await createStoredFile({
    payload: args.file.buffer,
    originalFileName: args.file.originalname || 'image',
    mimeType: args.file.mimetype,
    uploadedByUserId: args.actor.userId,
    storageDomain: 'WHITEBOARD_ATTACHMENT',
  });

  await linkStoredFile({
    fileId,
    ownerType: StoredFileOwnerType.WHITEBOARD,
    ownerId: args.whiteboardId,
    kind: StoredFileKind.WHITEBOARD_ATTACHMENT,
  });

  const file = await prisma.storedFile.findUnique({
    where: { id: fileId },
    select: { id: true, originalFileName: true, mimeType: true, sizeBytes: true },
  });

  if (!file) throw new Error('Upload failed');

  return {
    fileId: file.id,
    fileName: file.originalFileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    downloadUrl: `/api/workspaces/${args.workspaceId}/whiteboards/${args.whiteboardId}/attachments/${file.id}/download`,
  };
}

export async function listWhiteboardAttachments(args: {
  workspaceId: string;
  whiteboardId: string;
}): Promise<
  Array<{
    fileId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>
> {
  await loadWhiteboard(args.workspaceId, args.whiteboardId);

  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.WHITEBOARD,
      ownerId: args.whiteboardId,
      kind: StoredFileKind.WHITEBOARD_ATTACHMENT,
      file: { deletedAt: null },
    },
    include: {
      file: {
        select: {
          id: true,
          originalFileName: true,
          mimeType: true,
          sizeBytes: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return links.map((l) => ({
    fileId: l.file.id,
    fileName: l.file.originalFileName,
    mimeType: l.file.mimeType,
    sizeBytes: l.file.sizeBytes,
    createdAt: l.createdAt.toISOString(),
  }));
}

export async function streamWhiteboardAttachmentDownload(args: {
  workspaceId: string;
  whiteboardId: string;
  fileId: string;
  res: Response;
}): Promise<void> {
  await loadWhiteboard(args.workspaceId, args.whiteboardId);

  const link = await prisma.storedFileLink.findFirst({
    where: {
      ownerType: StoredFileOwnerType.WHITEBOARD,
      ownerId: args.whiteboardId,
      kind: StoredFileKind.WHITEBOARD_ATTACHMENT,
      fileId: args.fileId,
      file: { deletedAt: null },
    },
    include: {
      file: {
        select: {
          id: true,
          mimeType: true,
          originalFileName: true,
          storageKey: true,
        },
      },
    },
  });

  if (!link) {
    args.res.status(404).json({ success: false, message: 'Attachment not found' });
    return;
  }

  const stream = await getStorageAdapter().createReadStream(link.file.storageKey);
  args.res.setHeader('Content-Type', link.file.mimeType);
  args.res.setHeader(
    'Content-Disposition',
    `inline; filename="${encodeURIComponent(link.file.originalFileName)}"`
  );
  stream.pipe(args.res);
}

export async function deleteWhiteboardAttachment(args: {
  workspaceId: string;
  whiteboardId: string;
  fileId: string;
  actor: WhiteboardActor;
}): Promise<void> {
  await assertWhiteboardEdit(args.actor, args.workspaceId);
  await loadWhiteboard(args.workspaceId, args.whiteboardId);

  await unlinkStoredFileByLinkTarget({
    fileId: args.fileId,
    ownerType: StoredFileOwnerType.WHITEBOARD,
    ownerId: args.whiteboardId,
    kind: StoredFileKind.WHITEBOARD_ATTACHMENT,
  });
}
