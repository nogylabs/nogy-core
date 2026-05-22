import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import prisma from '../persistence/prisma.js';
import {
  createActivityAttachmentStorageKey,
  createPartitionedStorageKey,
  createUserAvatarStorageKey,
  createWikiAttachmentStorageKey,
  getStorageAdapter,
} from './storage.service.js';

type FilePayload = Buffer | string;

function payloadSizeBytes(payload: FilePayload): number {
  return Buffer.isBuffer(payload) ? payload.length : Buffer.byteLength(payload);
}

function payloadSha256(payload: FilePayload): string {
  return createHash('sha256').update(payload).digest('hex');
}

export async function createStoredFile(params: {
  payload: FilePayload;
  originalFileName: string;
  mimeType: string;
  uploadedByUserId: string;
  /** When set, writes under `users/avatars/…` (NG-511). */
  userAvatarUserId?: string;
  /** @deprecated Use userAvatarUserId — kept for callers not yet migrated. */
  personalAvatarUserId?: string;
  /** Activity attachment blobs under `activities/attachments/aa/bb/…`. */
  activityAttachment?: boolean;
  /** Wiki page attachment under `wiki/attachments/{workspaceId}/{wikiPageId}/…`. */
  wikiAttachment?: { workspaceId: string; wikiPageId: string };
}): Promise<{ id: string; storageKey: string }> {
  const avatarUserId = params.userAvatarUserId ?? params.personalAvatarUserId;
  const flags = [avatarUserId, params.activityAttachment, params.wikiAttachment].filter(Boolean);
  if (flags.length > 1) {
    throw new Error('createStoredFile: only one storage profile may be set');
  }
  const id = randomUUID();
  const storageKey = avatarUserId
    ? createUserAvatarStorageKey(avatarUserId, id, params.mimeType)
    : params.activityAttachment
      ? createActivityAttachmentStorageKey(id)
      : params.wikiAttachment
        ? createWikiAttachmentStorageKey(
            params.wikiAttachment.workspaceId,
            params.wikiAttachment.wikiPageId,
            id
          )
        : createPartitionedStorageKey(id);
  const adapter = getStorageAdapter();

  await adapter.putObject(storageKey, params.payload, params.mimeType);

  const created = await prisma.storedFile.create({
    data: {
      id,
      originalFileName: params.originalFileName,
      mimeType: params.mimeType,
      sizeBytes: payloadSizeBytes(params.payload),
      storageKey,
      checksumSha256: payloadSha256(params.payload),
      uploadedByUserId: params.uploadedByUserId,
    },
    select: {
      id: true,
      storageKey: true,
    },
  });

  return created;
}

export async function linkStoredFile(params: {
  fileId: string;
  ownerType: StoredFileOwnerType;
  ownerId: string;
  kind: StoredFileKind;
  position?: number | null;
  isPrimary?: boolean;
}) {
  return prisma.storedFileLink.create({
    data: {
      fileId: params.fileId,
      ownerType: params.ownerType,
      ownerId: params.ownerId,
      kind: params.kind,
      position: params.position ?? null,
      isPrimary: params.isPrimary ?? false,
    },
  });
}

export async function unlinkStoredFileLink(linkId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const link = await tx.storedFileLink.findUnique({
      where: { id: linkId },
      select: { id: true, fileId: true },
    });

    if (!link) {
      return;
    }

    await tx.storedFileLink.delete({
      where: { id: link.id },
    });

    const remainingLinks = await tx.storedFileLink.count({
      where: { fileId: link.fileId },
    });

    if (remainingLinks === 0) {
      await tx.storedFile.update({
        where: { id: link.fileId },
        data: { deletedAt: new Date() },
      });
    }
  });
}

export async function unlinkStoredFileByLinkTarget(params: {
  fileId: string;
  ownerType: StoredFileOwnerType;
  ownerId: string;
  kind: StoredFileKind;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const link = await tx.storedFileLink.findUnique({
      where: {
        fileId_ownerType_ownerId_kind: {
          fileId: params.fileId,
          ownerType: params.ownerType,
          ownerId: params.ownerId,
          kind: params.kind,
        },
      },
      select: { id: true, fileId: true },
    });

    if (!link) {
      return;
    }

    await tx.storedFileLink.delete({
      where: { id: link.id },
    });

    const remainingLinks = await tx.storedFileLink.count({
      where: { fileId: link.fileId },
    });

    if (remainingLinks === 0) {
      await tx.storedFile.update({
        where: { id: link.fileId },
        data: { deletedAt: new Date() },
      });
    }
  });
}

export async function getStoredFileBufferById(fileId: string): Promise<Buffer | null> {
  const file = await prisma.storedFile.findUnique({
    where: { id: fileId },
    select: {
      id: true,
      storageKey: true,
      deletedAt: true,
    },
  });

  if (!file || file.deletedAt) {
    return null;
  }

  return getStorageAdapter().getObject(file.storageKey);
}
