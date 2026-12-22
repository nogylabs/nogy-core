import { createHash } from 'crypto';
import { Readable } from 'stream';
import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createStoredFile,
  linkStoredFile,
  unlinkStoredFileByLinkTarget,
} from '../../../platform/storage/stored-file.service.js';
import { getStorageAdapter } from '../../../platform/storage/storage.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertWikiEdit, assertWikiView, type WikiActor } from '../wiki-authz.js';
import type { WikiAttachmentListItem, WikiAttachmentUploadResult } from '../wiki-attachment.types.js';
import {
  parseWikiPreviewOriginalFileId,
  wikiPreviewStoredFileName,
} from '../utils/wiki-attachment-url.js';
import { isWikiPreviewStoredFileName } from '../utils/wiki-markdown-strip.js';
import {
  buildWikiImagePreviewBuffer,
  isRasterImageMime,
} from './wiki-image-optimize.service.js';
import { getWorkspaceIdForPage } from './wiki-page.service.js';
import { envNogy } from '../../../platform/env/nogy-env.js';

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
]);

export function getWikiMaxUploadBytes(): number {
  const raw = envNogy(process.env, 'UPLOAD_MAX_BYTES');
  const parsed = raw ? Number(raw) : 15 * 1024 * 1024;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15 * 1024 * 1024;
}

export function assertWikiUploadMime(mimeType: string): void {
  const m = (mimeType || 'application/octet-stream').toLowerCase();
  if (!ALLOWED_MIME.has(m)) {
    throw new Error('File type not allowed for wiki attachments');
  }
}

function userDisplayName(user: { fullName: string | null; email: string | null }): string {
  const name = user.fullName?.trim();
  if (name) return name;
  return user.email || 'Unknown';
}

async function loadPageWorkspace(wikiPageId: string) {
  const workspaceId = await getWorkspaceIdForPage(wikiPageId);
  if (!workspaceId) return null;
  const page = await prisma.wikiPage.findFirst({
    where: { id: wikiPageId, archivedAt: null },
    select: { id: true },
  });
  if (!page) return null;
  return { wikiPageId: page.id, workspaceId };
}

async function findPreviewFile(originalFileId: string) {
  return prisma.storedFile.findFirst({
    where: {
      originalFileName: wikiPreviewStoredFileName(originalFileId),
      deletedAt: null,
    },
    select: { id: true, mimeType: true, sizeBytes: true, storageKey: true },
  });
}

async function softDeletePreviewForOriginal(originalFileId: string, when: Date): Promise<void> {
  await prisma.storedFile.updateMany({
    where: {
      originalFileName: wikiPreviewStoredFileName(originalFileId),
      deletedAt: null,
    },
    data: { deletedAt: when },
  });
}

function toListItem(params: {
  file: {
    id: string;
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedByUser: { id: string; fullName: string | null; email: string | null } | null;
  };
  linkCreatedAt: Date;
  hasPreview: boolean;
}): WikiAttachmentListItem {
  if (!params.file.uploadedByUser) throw new Error('Attachment has no internal uploader');
  return {
    attachmentId: params.file.id,
    fileName: params.file.originalFileName,
    mimeType: params.file.mimeType,
    sizeBytes: params.file.sizeBytes,
    createdAt: params.linkCreatedAt.toISOString(),
    hasPreview: params.hasPreview,
    isImage: isRasterImageMime(params.file.mimeType),
    uploadedBy: {
      id: params.file.uploadedByUser.id,
      name: userDisplayName(params.file.uploadedByUser),
    },
  };
}

export async function listWikiPageAttachments(params: {
  wikiPageId: string;
  actor: WikiActor;
}): Promise<WikiAttachmentListItem[] | null> {
  const ctx = await loadPageWorkspace(params.wikiPageId);
  if (!ctx) return null;

  await assertWikiView(params.actor, ctx.workspaceId);

  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.WIKI_PAGE,
      ownerId: params.wikiPageId,
      kind: StoredFileKind.WIKI_ATTACHMENT,
      file: { deletedAt: null },
    },
    include: {
      file: {
        include: {
          uploadedByUser: { select: { id: true, fullName: true, email: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const items: WikiAttachmentListItem[] = [];
  for (const link of links) {
    if (isWikiPreviewStoredFileName(link.file.originalFileName)) continue;
    const preview = isRasterImageMime(link.file.mimeType)
      ? await findPreviewFile(link.file.id)
      : null;
    items.push(
      toListItem({
        file: link.file,
        linkCreatedAt: link.createdAt,
        hasPreview: !!preview,
      })
    );
  }
  return items;
}

export async function uploadWikiPageAttachment(params: {
  wikiPageId: string;
  actor: WikiActor;
  buffer: Buffer;
  originalFileName: string;
  mimeType: string;
}): Promise<WikiAttachmentUploadResult | null> {
  const ctx = await loadPageWorkspace(params.wikiPageId);
  if (!ctx) return null;

  await assertWikiEdit(params.actor, ctx.workspaceId);
  assertWikiUploadMime(params.mimeType);

  const max = getWikiMaxUploadBytes();
  if (params.buffer.length > max) {
    throw new Error(`File too large (max ${max} bytes)`);
  }

  const displayName = params.originalFileName?.trim() || 'upload';
  const mimeType = params.mimeType.toLowerCase();

  const { id: fileId } = await createStoredFile({
    payload: params.buffer,
    originalFileName: displayName,
    mimeType,
    uploadedByUserId: params.actor.userId,
    storageDomain: 'WIKI_ATTACHMENT',
  });

  let hasPreview = false;
  if (isRasterImageMime(mimeType)) {
    try {
      const preview = await buildWikiImagePreviewBuffer(params.buffer, mimeType);
      await createStoredFile({
        payload: preview.buffer,
        originalFileName: wikiPreviewStoredFileName(fileId),
        mimeType: preview.mimeType,
        uploadedByUserId: params.actor.userId,
        storageDomain: 'WIKI_ATTACHMENT',
      });
      hasPreview = true;
    } catch (err) {
      console.warn('Wiki image preview generation failed:', err);
    }
  }

  const link = await linkStoredFile({
    fileId,
    ownerType: StoredFileOwnerType.WIKI_PAGE,
    ownerId: params.wikiPageId,
    kind: StoredFileKind.WIKI_ATTACHMENT,
  });

  const file = await prisma.storedFile.findUnique({
    where: { id: fileId },
    include: {
      uploadedByUser: { select: { id: true, fullName: true, email: true } },
    },
  });

  if (!file) return null;

  return toListItem({
    file,
    linkCreatedAt: link.createdAt,
    hasPreview,
  });
}

export async function resolveWikiAttachmentForDownload(params: {
  attachmentId: string;
  variant: 'preview' | 'original';
  actor: WikiActor;
}): Promise<
  | null
  | {
      mimeType: string;
      originalFileName: string;
      storageKey: string;
      sizeBytes: number;
      disposition: 'inline' | 'attachment';
    }
> {
  const file = await prisma.storedFile.findFirst({
    where: { id: params.attachmentId, deletedAt: null },
    include: {
      links: {
        where: { kind: StoredFileKind.WIKI_ATTACHMENT, ownerType: StoredFileOwnerType.WIKI_PAGE },
        take: 1,
      },
    },
  });

  if (!file) return null;

  const previewParentId = parseWikiPreviewOriginalFileId(file.originalFileName);
  const originalId = previewParentId ?? file.id;

  const ownerLink =
    file.links[0] ??
    (await prisma.storedFileLink.findFirst({
      where: {
        fileId: originalId,
        kind: StoredFileKind.WIKI_ATTACHMENT,
        ownerType: StoredFileOwnerType.WIKI_PAGE,
      },
    }));

  if (!ownerLink) return null;

  const workspaceId = await getWorkspaceIdForPage(ownerLink.ownerId);
  if (!workspaceId) return null;
  await assertWikiView(params.actor, workspaceId);

  const original =
    previewParentId && previewParentId !== file.id
      ? await prisma.storedFile.findFirst({
          where: { id: originalId, deletedAt: null },
        })
      : file;

  if (!original) return null;

  const displayName = isWikiPreviewStoredFileName(original.originalFileName)
    ? 'image'
    : original.originalFileName;

  // NG-772-P7 — animated GIFs must not be served as flattened WebP stills.
  if (original.mimeType.toLowerCase() === 'image/gif') {
    return {
      mimeType: original.mimeType,
      originalFileName: displayName,
      storageKey: original.storageKey,
      sizeBytes: original.sizeBytes,
      disposition: 'inline',
    };
  }

  if (params.variant === 'preview' && isRasterImageMime(original.mimeType)) {
    const preview = await findPreviewFile(original.id);
    if (preview) {
      return {
        mimeType: preview.mimeType,
        originalFileName: displayName,
        storageKey: preview.storageKey,
        sizeBytes: preview.sizeBytes,
        disposition: 'inline',
      };
    }
  }

  return {
    mimeType: original.mimeType,
    originalFileName: displayName,
    storageKey: original.storageKey,
    sizeBytes: original.sizeBytes,
    disposition:
      params.variant === 'original' || !isRasterImageMime(original.mimeType)
        ? 'attachment'
        : 'inline',
  };
}

export async function streamWikiAttachmentDownload(params: {
  attachmentId: string;
  variant: 'preview' | 'original';
  actor: WikiActor;
}): Promise<Readable | null> {
  const meta = await resolveWikiAttachmentForDownload(params);
  if (!meta) return null;
  return getStorageAdapter().createReadStream(meta.storageKey);
}

export async function findWikiPagesReferencingAttachment(params: {
  attachmentId: string;
  workspaceId: string;
}): Promise<string[]> {
  const needle = `/api/wiki/attachments/${params.attachmentId}/download`;
  const pages = await prisma.wikiPage.findMany({
    where: {
      archivedAt: null,
      wikiSpace: { workspaceId: params.workspaceId, deletedAt: null },
      contentMarkdown: { contains: needle },
    },
    select: { id: true },
  });
  return pages.map((p) => p.id);
}

export type DeleteWikiAttachmentMcpResult =
  | { status: 'ok' }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'referenced'; referencedBy: string[] };

export async function deleteWikiAttachmentMcp(params: {
  attachmentId: string;
  actor: WikiActor;
  deleteIfReferenced?: boolean;
}): Promise<DeleteWikiAttachmentMcpResult> {
  const file = await prisma.storedFile.findFirst({
    where: {
      id: params.attachmentId,
      deletedAt: null,
      links: {
        some: {
          ownerType: StoredFileOwnerType.WIKI_PAGE,
          kind: StoredFileKind.WIKI_ATTACHMENT,
        },
      },
    },
    select: {
      id: true,
      links: {
        where: { kind: StoredFileKind.WIKI_ATTACHMENT, ownerType: StoredFileOwnerType.WIKI_PAGE },
        select: { ownerId: true },
        take: 1,
      },
    },
  });

  if (!file?.links[0]) return { status: 'not_found' };

  const workspaceId = await getWorkspaceIdForPage(file.links[0].ownerId);
  if (!workspaceId) return { status: 'not_found' };

  if (params.deleteIfReferenced !== true) {
    const referencedBy = await findWikiPagesReferencingAttachment({
      attachmentId: params.attachmentId,
      workspaceId,
    });
    if (referencedBy.length > 0) {
      return { status: 'referenced', referencedBy };
    }
  }

  const outcome = await deleteWikiAttachment({
    attachmentId: params.attachmentId,
    actor: params.actor,
  });
  if (outcome === 'ok') return { status: 'ok' };
  if (outcome === 'forbidden') return { status: 'forbidden' };
  return { status: 'not_found' };
}

export async function deleteWikiAttachment(params: {
  attachmentId: string;
  actor: WikiActor;
}): Promise<'ok' | 'not_found' | 'forbidden'> {
  const file = await prisma.storedFile.findFirst({
    where: {
      id: params.attachmentId,
      deletedAt: null,
      links: {
        some: {
          ownerType: StoredFileOwnerType.WIKI_PAGE,
          kind: StoredFileKind.WIKI_ATTACHMENT,
        },
      },
    },
    select: {
      id: true,
      links: {
        where: { kind: StoredFileKind.WIKI_ATTACHMENT, ownerType: StoredFileOwnerType.WIKI_PAGE },
        select: { ownerId: true },
        take: 1,
      },
    },
  });

  if (!file?.links[0]) return 'not_found';

  const workspaceId = await getWorkspaceIdForPage(file.links[0].ownerId);
  if (!workspaceId) return 'not_found';

  try {
    await assertWikiEdit(params.actor, workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError && e.statusCode === 403) return 'forbidden';
    throw e;
  }

  const now = new Date();
  await unlinkStoredFileByLinkTarget({
    fileId: file.id,
    ownerType: StoredFileOwnerType.WIKI_PAGE,
    ownerId: file.links[0].ownerId,
    kind: StoredFileKind.WIKI_ATTACHMENT,
  });
  await softDeletePreviewForOriginal(file.id, now);

  return 'ok';
}

export async function replaceWikiAttachmentContent(params: {
  attachmentId: string;
  actor: WikiActor;
  buffer: Buffer;
  mimeType: string;
}): Promise<'ok' | 'not_found' | 'forbidden' | 'invalid'> {
  const file = await prisma.storedFile.findFirst({
    where: {
      id: params.attachmentId,
      deletedAt: null,
      links: {
        some: {
          ownerType: StoredFileOwnerType.WIKI_PAGE,
          kind: StoredFileKind.WIKI_ATTACHMENT,
        },
      },
    },
    select: {
      id: true,
      storageKey: true,
      originalFileName: true,
      links: {
        where: { kind: StoredFileKind.WIKI_ATTACHMENT, ownerType: StoredFileOwnerType.WIKI_PAGE },
        select: { ownerId: true },
        take: 1,
      },
    },
  });

  if (!file?.links[0]) return 'not_found';
  if (isWikiPreviewStoredFileName(file.originalFileName)) return 'invalid';

  const workspaceId = await getWorkspaceIdForPage(file.links[0].ownerId);
  if (!workspaceId) return 'not_found';

  try {
    await assertWikiEdit(params.actor, workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError && e.statusCode === 403) return 'forbidden';
    throw e;
  }

  try {
    assertWikiUploadMime(params.mimeType);
  } catch {
    return 'invalid';
  }

  const max = getWikiMaxUploadBytes();
  if (params.buffer.length > max) return 'invalid';

  const mimeType = params.mimeType.toLowerCase();
  const adapter = getStorageAdapter();
  await adapter.putObject(file.storageKey, params.buffer, mimeType);

  const checksumSha256 = createHash('sha256').update(params.buffer).digest('hex');
  await prisma.storedFile.update({
    where: { id: file.id },
    data: {
      mimeType,
      sizeBytes: params.buffer.length,
      checksumSha256,
    },
  });

  if (isRasterImageMime(mimeType)) {
    try {
      const built = await buildWikiImagePreviewBuffer(params.buffer, mimeType);
      const preview = await findPreviewFile(file.id);
      if (preview) {
        await adapter.putObject(preview.storageKey, built.buffer, built.mimeType);
        await prisma.storedFile.update({
          where: { id: preview.id },
          data: {
            mimeType: built.mimeType,
            sizeBytes: built.buffer.length,
            checksumSha256: createHash('sha256').update(built.buffer).digest('hex'),
          },
        });
      } else {
        await createStoredFile({
          payload: built.buffer,
          originalFileName: wikiPreviewStoredFileName(file.id),
          mimeType: built.mimeType,
          uploadedByUserId: params.actor.userId,
          storageDomain: 'WIKI_ATTACHMENT',
        });
      }
    } catch (err) {
      console.warn('Wiki crop preview regeneration failed:', err);
    }
  }

  return 'ok';
}

export async function softDeleteWikiPreviewBlobsForFileIds(fileIds: string[], when: Date): Promise<void> {
  if (fileIds.length === 0) return;
  await prisma.storedFile.updateMany({
    where: {
      deletedAt: null,
      originalFileName: { in: fileIds.map((id) => wikiPreviewStoredFileName(id)) },
    },
    data: { deletedAt: when },
  });
}

/** Clears soft-delete on wiki image preview blobs (NGB-052 restore). */
export async function restoreWikiPreviewBlobsForFileIds(fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return;
  await prisma.storedFile.updateMany({
    where: {
      originalFileName: { in: fileIds.map((id) => wikiPreviewStoredFileName(id)) },
    },
    data: { deletedAt: null },
  });
}
