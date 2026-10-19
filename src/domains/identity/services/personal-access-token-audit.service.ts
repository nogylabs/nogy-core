import prisma from '../../../platform/persistence/prisma.js';

export async function auditPatCreated(actorId: string, tokenId: string, name: string, expiresAt: Date | null) {
  await prisma.auditLog.create({
    data: {
      actorId,
      action: 'PAT_CREATED',
      targetType: 'PersonalAccessToken',
      targetId: tokenId,
      data: { tokenId, name, expiresAt: expiresAt?.toISOString() ?? null },
    },
  });
}

export async function auditPatRevoked(actorId: string, tokenId: string, name: string) {
  await prisma.auditLog.create({
    data: {
      actorId,
      action: 'PAT_REVOKED',
      targetType: 'PersonalAccessToken',
      targetId: tokenId,
      data: { tokenId, name },
    },
  });
}
