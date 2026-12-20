import sharp from 'sharp';
import { createHash, randomUUID } from 'node:crypto';
import prisma from '../../../platform/persistence/prisma.js';
import { createStorageKeyForDomain, getStorageAdapter } from '../../../platform/storage/storage.service.js';
import { policyId, transaction, type Actor } from './registry.js';
import { invalid, RegistryError, revision } from './validation.js';

const helpCentreLogoScope = {
  ownerType: 'HELP_CENTRE' as const,
  ownerId: policyId,
  kind: 'LOGO' as const,
  isPrimary: true,
};

export async function helpCentreHasLogo() {
  return Boolean(await prisma.storedFileLink.findFirst({
    where: { ...helpCentreLogoScope, file: { deletedAt: null, mimeType: 'image/png' } },
    select: { id: true },
  }));
}

export async function readHelpCentreLogo() {
  const link = await prisma.storedFileLink.findFirst({
    where: { ...helpCentreLogoScope, file: { deletedAt: null, mimeType: 'image/png' } },
    include: { file: true },
  });
  if (!link) throw new RegistryError(404, 'Logo unavailable');
  const bytes = await getStorageAdapter().getObject(link.file.storageKey);
  if (createHash('sha256').update(bytes).digest('hex') !== link.file.checksumSha256) {
    throw new RegistryError(404, 'Logo unavailable');
  }
  return bytes;
}

const HELP_CENTRE_LOGO_MAX_BYTES = 2 * 1024 * 1024;
const HELP_CENTRE_LOGO_MAX_BASE64 = Math.ceil((HELP_CENTRE_LOGO_MAX_BYTES * 4) / 3) + 16;

async function decodeLogo(image: unknown) {
  if (image === null) return undefined;
  if (typeof image !== 'string' || !image || image.length > HELP_CENTRE_LOGO_MAX_BASE64) invalid('Select a PNG or JPEG up to 2 MB.');
  const raw = Buffer.from(image, 'base64');
  if (!raw.length || raw.length > HELP_CENTRE_LOGO_MAX_BYTES) invalid('Select a PNG or JPEG up to 2 MB.');
  try {
    const source = sharp(raw, { limitInputPixels: 40_000_000, failOn: 'warning' });
    if (!['jpeg', 'png'].includes((await source.metadata()).format || '')) invalid('Unsupported image');
    return await source.rotate().resize(480, 160, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch (error) {
    if (error instanceof RegistryError) throw error;
    invalid('Choose a valid PNG or JPEG up to 2 MB.');
  }
}

export async function replaceHelpCentreLogo(actor: Actor, match: string | undefined, image: unknown) {
  const png = await decodeLogo(image);
  const storage = getStorageAdapter();
  const fileId = randomUUID();
  const storageKey = createStorageKeyForDomain('HELP_CENTRE_LOGO', fileId);
  if (png) await storage.putObject(storageKey, png, 'image/png');
  const previous: string[] = [];
  try {
    const result = await transaction(async (tx, prev) => {
      revision(match, prev.revision);
      const old = await tx.storedFileLink.findMany({
        where: helpCentreLogoScope,
        include: { file: true },
      });
      for (const link of old) {
        if (link.ownerType !== 'HELP_CENTRE' || link.ownerId !== policyId || link.kind !== 'LOGO') continue;
        await tx.storedFileLink.delete({ where: { id: link.id } });
        const remaining = await tx.storedFileLink.count({ where: { fileId: link.fileId } });
        if (remaining === 0) {
          await tx.storedFile.update({ where: { id: link.fileId }, data: { deletedAt: new Date() } });
          previous.push(link.file.storageKey);
        }
      }
      if (png) {
        await tx.storedFile.create({
          data: {
            id: fileId,
            storageKey,
            originalFileName: 'help-centre-logo.png',
            mimeType: 'image/png',
            checksumSha256: createHash('sha256').update(png).digest('hex'),
            sizeBytes: png.length,
            uploadedByUserId: actor.userId,
            links: { create: helpCentreLogoScope },
          },
        });
      }
      const current = prev.helpCentre && typeof prev.helpCentre === 'object' && !Array.isArray(prev.helpCentre)
        ? prev.helpCentre as Record<string, unknown>
        : {};
      const next = await tx.portalPolicy.update({
        where: { id: policyId },
        data: {
          helpCentre: { ...current, version: 1, logoMode: png ? 'custom' : 'inherit' },
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.userId,
          action: 'HELP_CENTRE_LOGO_CHANGED',
          targetType: 'PortalPolicy',
          targetId: policyId,
          data: JSON.parse(JSON.stringify({ before: prev.helpCentre, after: next.helpCentre })),
        },
      });
      return next;
    });
    await Promise.allSettled(previous.map((key) => storage.deleteObject(key)));
    return result;
  } catch (error) {
    if (png) await storage.deleteObject(storageKey);
    throw error;
  }
}
