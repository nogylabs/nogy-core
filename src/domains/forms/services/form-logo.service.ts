import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createStoredFile,
  getStoredFileBufferById,
  linkStoredFile,
  unlinkStoredFileLink,
} from '../../../platform/storage/stored-file.service.js';

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_BYTES = 5 * 1024 * 1024;

const logoWhere = (formId: string) => ({
  ownerType: StoredFileOwnerType.ACTIVITY_FORM,
  ownerId: formId,
  kind: StoredFileKind.LOGO,
  file: { deletedAt: null },
});

export function assertLogoFile(mimeType: string, sizeBytes: number): void {
  if (!IMAGE_MIMES.has(mimeType)) {
    throw Object.assign(new Error('Logo must be a PNG, JPEG, WEBP, or GIF'), { status: 400 });
  }
  if (sizeBytes > MAX_BYTES) {
    throw Object.assign(new Error('Logo must be 5 MB or smaller'), { status: 400 });
  }
}

export async function formLogoIds(formIds: string[]): Promise<Set<string>> {
  if (formIds.length === 0) return new Set();
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.ACTIVITY_FORM,
      ownerId: { in: formIds },
      kind: StoredFileKind.LOGO,
      file: { deletedAt: null },
    },
    select: { ownerId: true },
  });
  return new Set(links.map((link) => link.ownerId));
}

export async function readFormLogo(formId: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const link = await prisma.storedFileLink.findFirst({
    where: logoWhere(formId),
    include: { file: { select: { id: true, mimeType: true } } },
  });
  if (!link) return null;
  const buffer = await getStoredFileBufferById(link.file.id);
  if (!buffer) return null;
  return { buffer, mimeType: link.file.mimeType };
}

export async function replaceFormLogo(params: {
  formId: string;
  payload: Buffer;
  originalFileName: string;
  mimeType: string;
  uploadedByUserId: string;
}): Promise<void> {
  assertLogoFile(params.mimeType, params.payload.length);
  await clearFormLogo(params.formId);
  const created = await createStoredFile({
    payload: params.payload,
    originalFileName: params.originalFileName || 'logo',
    mimeType: params.mimeType,
    uploadedByUserId: params.uploadedByUserId,
    storageDomain: 'FORM_LOGO',
  });
  await linkStoredFile({
    fileId: created.id,
    ownerType: StoredFileOwnerType.ACTIVITY_FORM,
    ownerId: params.formId,
    kind: StoredFileKind.LOGO,
    isPrimary: true,
  });
}

export async function clearFormLogo(formId: string): Promise<void> {
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.ACTIVITY_FORM,
      ownerId: formId,
      kind: StoredFileKind.LOGO,
    },
    select: { id: true },
  });
  for (const link of links) {
    await unlinkStoredFileLink(link.id);
  }
}

export async function copyFormLogo(fromFormId: string, toFormId: string): Promise<void> {
  const link = await prisma.storedFileLink.findFirst({
    where: logoWhere(fromFormId),
    select: { fileId: true },
  });
  if (!link) return;
  await linkStoredFile({
    fileId: link.fileId,
    ownerType: StoredFileOwnerType.ACTIVITY_FORM,
    ownerId: toFormId,
    kind: StoredFileKind.LOGO,
    isPrimary: true,
  });
}
