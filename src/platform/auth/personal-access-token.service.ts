import prisma from '../persistence/prisma.js';
import {
  MAX_ACTIVE_PATS_PER_USER,
  PAT_LAST_USED_THROTTLE_MS,
} from './personal-access-token.constants.js';
import {
  extractPatPrefix,
  generateOpaquePat,
  hashPat,
  isPersonalAccessToken,
  verifyPatHash,
} from './personal-access-token.crypto.js';
import {
  assertUserMayAuthenticate,
  loadUserForAuth,
  toReqUser,
  type AuthenticatedUser,
} from './authenticated-user.js';

export type PatListItem = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
};

function patStatus(row: {
  revokedAt: Date | null;
  expiresAt: Date | null;
}): PatListItem['status'] {
  if (row.revokedAt) return 'revoked';
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return 'expired';
  return 'active';
}

export async function countActivePats(userId: string): Promise<number> {
  const now = new Date();
  return prisma.personalAccessToken.count({
    where: {
      userId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
  });
}

export async function createPersonalAccessToken(
  userId: string,
  name: string,
  expiresAt: Date | null,
): Promise<{ token: string; record: PatListItem }> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new PatServiceError('Token name is required', 400);
  }
  if (trimmed.length > 120) {
    throw new PatServiceError('Token name must be at most 120 characters', 400);
  }

  const active = await countActivePats(userId);
  if (active >= MAX_ACTIVE_PATS_PER_USER) {
    throw new PatServiceError(`Maximum ${MAX_ACTIVE_PATS_PER_USER} active tokens per user`, 409);
  }

  const plaintext = generateOpaquePat();
  const tokenPrefix = extractPatPrefix(plaintext);
  const tokenHash = await hashPat(plaintext);

  const row = await prisma.personalAccessToken.create({
    data: {
      userId,
      createdBy: userId,
      name: trimmed,
      tokenPrefix,
      tokenHash,
      expiresAt,
    },
  });

  return {
    token: plaintext,
    record: {
      id: row.id,
      name: row.name,
      tokenPrefix: row.tokenPrefix,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      status: patStatus(row),
    },
  };
}

export async function listPersonalAccessTokens(userId: string): Promise<PatListItem[]> {
  const rows = await prisma.personalAccessToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    status: patStatus(row),
  }));
}

export async function revokePersonalAccessToken(userId: string, tokenId: string): Promise<PatListItem> {
  const row = await prisma.personalAccessToken.findFirst({
    where: { id: tokenId, userId },
  });
  if (!row) {
    throw new PatServiceError('Token not found', 404);
  }
  if (row.revokedAt) {
    return {
      id: row.id,
      name: row.name,
      tokenPrefix: row.tokenPrefix,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt.toISOString(),
      status: 'revoked',
    };
  }

  const updated = await prisma.personalAccessToken.update({
    where: { id: row.id },
    data: { revokedAt: new Date() },
  });

  return {
    id: updated.id,
    name: updated.name,
    tokenPrefix: updated.tokenPrefix,
    createdAt: updated.createdAt.toISOString(),
    lastUsedAt: updated.lastUsedAt?.toISOString() ?? null,
    expiresAt: updated.expiresAt?.toISOString() ?? null,
    revokedAt: updated.revokedAt?.toISOString() ?? null,
    status: 'revoked',
  };
}

export async function authenticateWithPersonalAccessToken(
  presentedToken: string,
): Promise<{ user: AuthenticatedUser; tokenId: string } | null> {
  if (!isPersonalAccessToken(presentedToken)) {
    return null;
  }

  const tokenPrefix = extractPatPrefix(presentedToken);
  const row = await prisma.personalAccessToken.findFirst({
    where: { tokenPrefix },
  });
  if (!row) {
    return null;
  }

  const hashOk = await verifyPatHash(row.tokenHash, presentedToken);
  if (!hashOk) {
    return null;
  }

  if (row.revokedAt) {
    return null;
  }

  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  const user = await loadUserForAuth(row.userId);
  if (!user || !assertUserMayAuthenticate(user.lifecycleStatus).ok) {
    return null;
  }

  const now = new Date();
  const shouldTouchLastUsed =
    !row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= PAT_LAST_USED_THROTTLE_MS;
  if (shouldTouchLastUsed) {
    void prisma.personalAccessToken
      .update({
        where: { id: row.id },
        data: { lastUsedAt: now },
      })
      .catch(() => undefined);
  }

  return { user: toReqUser(user), tokenId: row.id };
}

export class PatServiceError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = 'PatServiceError';
  }
}
