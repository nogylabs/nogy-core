import { createHash, randomUUID } from 'node:crypto';
import prisma from '../../../platform/persistence/prisma.js';
import { createStorageKeyForDomain, getStorageAdapter } from '../../../platform/storage/storage.service.js';
import { getMaxUploadBytes } from '../../activities/attachments/activity-attachment.service.js';
import { authorizeCustomerRequest } from './support.js';
import { invalid, RegistryError, text } from './validation.js';
import type { HostPortal } from './identity.js';

type Customer = { contactId: string; grantId: string; email: string; hash: string };
const portalMark = 'portal:';
const sha = (payload: Buffer) => portalMark + createHash('sha256').update(payload).digest('hex');

function kind(mime: string, name: string) {
  const value = (mime || '').toLowerCase();
  if (value.startsWith('image/')) return 'image';
  if (value.includes('pdf') || value.includes('word') || value.includes('document') || value.includes('text') || /\.(pdf|docx?|txt|md|rtf)$/i.test(name)) return 'doc';
  return 'other';
}

async function customerFiles(activityId: string) {
  return prisma.storedFileLink.findMany({
    where: { ownerType: 'ACTIVITY', ownerId: activityId, kind: 'ATTACHMENT', file: { deletedAt: null, checksumSha256: { startsWith: portalMark } } },
    include: { file: true },
    orderBy: { createdAt: 'desc' },
  });
}

export async function listCustomerAttachments(p: HostPortal, c: Customer, oid: string, ref: string) {
  const row = await authorizeCustomerRequest(p, c, oid, ref);
  const links = await customerFiles(row.activityId);
  return { attachments: links.map(link => ({
    id: link.file.id, fileName: link.file.originalFileName, mimeType: link.file.mimeType,
    sizeBytes: link.file.sizeBytes, createdAt: link.createdAt, kind: kind(link.file.mimeType, link.file.originalFileName),
  })) };
}

export async function addCustomerAttachment(p: HostPortal, c: Customer, oid: string, ref: string, body: Record<string, unknown>) {
  const row = await authorizeCustomerRequest(p, c, oid, ref);
  const fileName = text(body.fileName, 'file name', 180).replace(/[/\\]/g, '_');
  const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim().slice(0, 120) : 'application/octet-stream';
  if (typeof body.payload !== 'string' || !body.payload.length) invalid('Choose a file to upload');
  const payload = Buffer.from(body.payload, 'base64');
  if (!payload.length || payload.length > getMaxUploadBytes()) invalid('Choose a file within the upload limit');
  const id = randomUUID();
  const storageKey = createStorageKeyForDomain('ACTIVITY_ATTACHMENT', id);
  const storage = getStorageAdapter();
  await storage.putObject(storageKey, payload, mimeType);
  try {
    await prisma.$transaction(async tx => {
      await tx.storedFile.create({
        data: {
          id, originalFileName: fileName, mimeType, sizeBytes: payload.length, storageKey,
          checksumSha256: sha(payload), uploadedByUserId: null,
          links: { create: { ownerType: 'ACTIVITY', ownerId: row.activityId, kind: 'ATTACHMENT' } },
        },
      });
    });
  } catch (error) {
    await storage.deleteObject(storageKey);
    throw error;
  }
  return listCustomerAttachments(p, c, oid, ref);
}

export async function readCustomerAttachment(p: HostPortal, c: Customer, oid: string, ref: string, fileId: string) {
  const row = await authorizeCustomerRequest(p, c, oid, ref);
  const link = await prisma.storedFileLink.findFirst({
    where: { ownerType: 'ACTIVITY', ownerId: row.activityId, kind: 'ATTACHMENT', fileId, file: { deletedAt: null, checksumSha256: { startsWith: portalMark } } },
    include: { file: true },
  });
  if (!link) throw new RegistryError(404, 'Attachment unavailable');
  return { file: link.file, bytes: await getStorageAdapter().getObject(link.file.storageKey) };
}
