import { createHash, randomBytes } from 'crypto';
import prisma from '../../../platform/persistence/prisma.js';

const PREVIEW_MS = 30 * 60 * 1000;

export function hashPreviewToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function issuePreviewToken(formId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + PREVIEW_MS);
  await prisma.activityFormPreviewToken.create({
    data: { formId, tokenHash: hashPreviewToken(token), expiresAt },
  });
  return { token, expiresAt };
}

export async function findValidPreview(formId: string, token: string | undefined) {
  if (!token) return null;
  return prisma.activityFormPreviewToken.findFirst({
    where: { formId, tokenHash: hashPreviewToken(token), expiresAt: { gt: new Date() } },
    select: { id: true },
  });
}
