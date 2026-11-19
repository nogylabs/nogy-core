import { createHash, randomUUID } from 'crypto';
import { WikiPageEditHandoffStatus } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getWikiDraftTimingConfig } from '../wiki-draft-config.js';
import { WikiValidationError } from './wiki-page.service.js';
import { getWorkspaceIdForPage } from './wiki-page.service.js';

export class WikiLeaseError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, code: string, statusCode = 409) {
    super(message);
    this.name = 'WikiLeaseError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function leaseExpiryDate(): Date {
  return new Date(Date.now() + getWikiDraftTimingConfig().leaseTtlMs);
}

function handoffExpiryDate(): Date {
  return new Date(Date.now() + getWikiDraftTimingConfig().leaseTtlMs);
}

function isExpired(expiresAt: Date): boolean {
  return expiresAt.getTime() <= Date.now();
}

export type LeaseDto = {
  pageId: string;
  holderUserId: string | null;
  holderName: string | null;
  sessionId: string | null;
  fencingToken: number | null;
  expiresAt: string | null;
  isHolder: boolean;
  pendingHandoff: {
    id: string;
    requesterUserId: string;
    requesterName: string | null;
    expiresAt: string;
  } | null;
};

async function mapLease(pageId: string, viewerUserId: string): Promise<LeaseDto> {
  const lease = await prisma.wikiPageEditLease.findUnique({
    where: { pageId },
    include: { holder: { select: { id: true, fullName: true, email: true } } },
  });
  const pending = await prisma.wikiPageEditHandoffRequest.findFirst({
    where: { pageId, status: WikiPageEditHandoffStatus.PENDING, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
    include: { requester: { select: { id: true, fullName: true, email: true } } },
  });

  if (!lease || isExpired(lease.expiresAt)) {
    return {
      pageId,
      holderUserId: null,
      holderName: null,
      sessionId: null,
      fencingToken: null,
      expiresAt: null,
      isHolder: false,
      pendingHandoff: pending
        ? {
            id: pending.id,
            requesterUserId: pending.requesterUserId,
            requesterName: pending.requester.fullName ?? pending.requester.email,
            expiresAt: pending.expiresAt.toISOString(),
          }
        : null,
    };
  }

  return {
    pageId,
    holderUserId: lease.holderUserId,
    holderName: lease.holder.fullName ?? lease.holder.email,
    sessionId: lease.sessionId,
    fencingToken: lease.fencingToken,
    expiresAt: lease.expiresAt.toISOString(),
    isHolder: lease.holderUserId === viewerUserId,
    pendingHandoff: pending
      ? {
          id: pending.id,
          requesterUserId: pending.requesterUserId,
          requesterName: pending.requester.fullName ?? pending.requester.email,
          expiresAt: pending.expiresAt.toISOString(),
        }
      : null,
  };
}

async function requirePage(pageId: string): Promise<void> {
  const ws = await getWorkspaceIdForPage(pageId);
  if (!ws) throw new WikiValidationError('Page not found', 404);
}

export async function getEditLease(pageId: string, viewerUserId: string): Promise<LeaseDto> {
  await requirePage(pageId);
  return mapLease(pageId, viewerUserId);
}

/** Acquire lease if free/expired, or renew if same holder+session. */
export async function acquireEditLease(params: {
  pageId: string;
  userId: string;
  sessionId?: string;
}): Promise<LeaseDto & { acquired: boolean }> {
  await requirePage(params.pageId);
  const sessionId = params.sessionId?.trim() || randomUUID();
  const expiresAt = leaseExpiryDate();

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.wikiPageEditLease.findUnique({ where: { pageId: params.pageId } });
    if (existing && !isExpired(existing.expiresAt)) {
      // Same session → renew. Same user, new session → rebind (handoff accept / tab recovery).
      if (existing.holderUserId === params.userId) {
        const renewed = await tx.wikiPageEditLease.update({
          where: { pageId: params.pageId },
          data: {
            sessionId,
            fencingToken:
              existing.sessionId === sessionId
                ? existing.fencingToken
                : existing.fencingToken + 1,
            expiresAt,
            lastHeartbeatAt: new Date(),
          },
        });
        return { lease: renewed, acquired: true };
      }
      throw new WikiLeaseError('Page is being edited by another user', 'LEASE_HELD', 409);
    }

    const fencingToken = existing ? existing.fencingToken + 1 : 1;
    const lease = await tx.wikiPageEditLease.upsert({
      where: { pageId: params.pageId },
      create: {
        id: randomUUID(),
        pageId: params.pageId,
        holderUserId: params.userId,
        sessionId,
        fencingToken,
        expiresAt,
        lastHeartbeatAt: new Date(),
      },
      update: {
        holderUserId: params.userId,
        sessionId,
        fencingToken,
        expiresAt,
        lastHeartbeatAt: new Date(),
      },
    });

    await tx.wikiPageEditHandoffRequest.updateMany({
      where: { pageId: params.pageId, status: WikiPageEditHandoffStatus.PENDING },
      data: { status: WikiPageEditHandoffStatus.EXPIRED, resolvedAt: new Date() },
    });

    return { lease, acquired: true };
  });

  const dto = await mapLease(params.pageId, params.userId);
  return { ...dto, sessionId: result.lease.sessionId, fencingToken: result.lease.fencingToken, acquired: true };
}

export async function renewEditLease(params: {
  pageId: string;
  userId: string;
  sessionId: string;
  fencingToken: number;
}): Promise<LeaseDto> {
  await requirePage(params.pageId);
  const updated = await prisma.wikiPageEditLease.updateMany({
    where: {
      pageId: params.pageId,
      holderUserId: params.userId,
      sessionId: params.sessionId,
      fencingToken: params.fencingToken,
      expiresAt: { gt: new Date() },
    },
    data: { expiresAt: leaseExpiryDate(), lastHeartbeatAt: new Date() },
  });
  if (updated.count === 0) {
    throw new WikiLeaseError('Lease renew failed (stale or expired)', 'LEASE_STALE', 409);
  }
  return mapLease(params.pageId, params.userId);
}

export async function releaseEditLease(params: {
  pageId: string;
  userId: string;
  sessionId: string;
  fencingToken: number;
}): Promise<LeaseDto> {
  await requirePage(params.pageId);
  await prisma.wikiPageEditLease.deleteMany({
    where: {
      pageId: params.pageId,
      holderUserId: params.userId,
      sessionId: params.sessionId,
      fencingToken: params.fencingToken,
    },
  });
  return mapLease(params.pageId, params.userId);
}

export async function requestEditHandoff(params: {
  pageId: string;
  requesterUserId: string;
}): Promise<LeaseDto> {
  await requirePage(params.pageId);
  const lease = await prisma.wikiPageEditLease.findUnique({ where: { pageId: params.pageId } });
  if (!lease || isExpired(lease.expiresAt)) {
    throw new WikiValidationError('No active editor to request from', 400);
  }
  if (lease.holderUserId === params.requesterUserId) {
    throw new WikiValidationError('You already hold the editing lease', 400);
  }

  await prisma.wikiPageEditHandoffRequest.create({
    data: {
      id: randomUUID(),
      pageId: params.pageId,
      requesterUserId: params.requesterUserId,
      status: WikiPageEditHandoffStatus.PENDING,
      expiresAt: handoffExpiryDate(),
    },
  });
  return mapLease(params.pageId, params.requesterUserId);
}

export async function resolveEditHandoff(params: {
  pageId: string;
  holderUserId: string;
  sessionId: string;
  fencingToken: number;
  accept: boolean;
  requestId?: string;
}): Promise<LeaseDto> {
  await requirePage(params.pageId);

  await prisma.$transaction(async (tx) => {
    const lease = await tx.wikiPageEditLease.findUnique({ where: { pageId: params.pageId } });
    if (
      !lease ||
      isExpired(lease.expiresAt) ||
      lease.holderUserId !== params.holderUserId ||
      lease.sessionId !== params.sessionId ||
      lease.fencingToken !== params.fencingToken
    ) {
      throw new WikiLeaseError('Not the active lease holder', 'LEASE_STALE', 409);
    }

    const pending = await tx.wikiPageEditHandoffRequest.findFirst({
      where: {
        pageId: params.pageId,
        status: WikiPageEditHandoffStatus.PENDING,
        expiresAt: { gt: new Date() },
        ...(params.requestId ? { id: params.requestId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!pending) throw new WikiValidationError('No pending handoff request', 404);

    if (!params.accept) {
      await tx.wikiPageEditHandoffRequest.update({
        where: { id: pending.id },
        data: { status: WikiPageEditHandoffStatus.DENIED, resolvedAt: new Date() },
      });
      return;
    }

    await tx.wikiPageEditHandoffRequest.update({
      where: { id: pending.id },
      data: { status: WikiPageEditHandoffStatus.ACCEPTED, resolvedAt: new Date() },
    });
    await tx.wikiPageEditLease.update({
      where: { pageId: params.pageId },
      data: {
        holderUserId: pending.requesterUserId,
        sessionId: randomUUID(),
        fencingToken: lease.fencingToken + 1,
        expiresAt: leaseExpiryDate(),
        lastHeartbeatAt: new Date(),
      },
    });
  });

  return mapLease(params.pageId, params.holderUserId);
}

/** Assert caller holds a live lease with matching fence (for draft writes). */
export async function assertValidLeaseFence(params: {
  pageId: string;
  userId: string;
  sessionId: string;
  fencingToken: number;
}): Promise<void> {
  const lease = await prisma.wikiPageEditLease.findUnique({ where: { pageId: params.pageId } });
  if (
    !lease ||
    isExpired(lease.expiresAt) ||
    lease.holderUserId !== params.userId ||
    lease.sessionId !== params.sessionId ||
    lease.fencingToken !== params.fencingToken
  ) {
    throw new WikiLeaseError('Editing lease required or stale', 'LEASE_REQUIRED', 409);
  }
}

export function hashWikiContent(markdown: string): string {
  return createHash('sha256').update(markdown, 'utf8').digest('hex');
}
