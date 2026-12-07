import { randomUUID } from 'crypto';
import { WikiPageDraftStatus, WikiPageEventType, WikiPagePublishedSource } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { normalizeWikiMarkdown } from '../wiki-normalize-markdown.js';
import { WIKI_MAX_MARKDOWN_BYTES } from '../wiki.constants.js';
import { buildWikiExcerpt } from '../../search/services/search-document.service.js';
import {
  WikiValidationError,
  WikiVersionConflictError,
  getWorkspaceIdForPage,
} from './wiki-page.service.js';
import { assertValidLeaseFence, hashWikiContent } from './wiki-edit-lease.service.js';
import { createWikiPageEvent } from './wiki-page-history.service.js';
import { commitMentionSideEffects } from '../../mentions/services/mention-commit.service.js';

export type WikiDraftDto = {
  pageId: string;
  contentMarkdown: string;
  draftVersion: number;
  basePublishedVersion: number;
  contentHash: string;
  status: WikiPageDraftStatus;
  lastEditedByUserId: string;
  updatedAt: string;
  publishedVersion: number;
  hasUnpublishedDraft: boolean;
};

function validateMarkdown(content: string): string {
  const body = normalizeWikiMarkdown(content);
  if (Buffer.byteLength(body, 'utf8') > WIKI_MAX_MARKDOWN_BYTES) {
    throw new WikiValidationError('Content exceeds 1 MiB limit', 413);
  }
  return body;
}

async function requireWorkspace(pageId: string): Promise<string> {
  const ws = await getWorkspaceIdForPage(pageId);
  if (!ws) throw new WikiValidationError('Page not found', 404);
  return ws;
}

export async function getSharedDraft(pageId: string): Promise<WikiDraftDto | null> {
  await requireWorkspace(pageId);
  const page = await prisma.wikiPage.findUnique({
    where: { id: pageId },
    select: { versionNumber: true },
  });
  if (!page) throw new WikiValidationError('Page not found', 404);

  const draft = await prisma.wikiPageDraft.findUnique({ where: { pageId } });
  if (!draft || draft.status !== WikiPageDraftStatus.ACTIVE) {
    return null;
  }

  return {
    pageId: draft.pageId,
    contentMarkdown: draft.contentMarkdown,
    draftVersion: draft.draftVersion,
    basePublishedVersion: draft.basePublishedVersion,
    contentHash: draft.contentHash,
    status: draft.status,
    lastEditedByUserId: draft.lastEditedByUserId,
    updatedAt: draft.updatedAt.toISOString(),
    publishedVersion: page.versionNumber,
    hasUnpublishedDraft: true,
  };
}

/** Ensure ACTIVE draft exists (from published body) or return existing. */
export async function ensureSharedDraft(params: {
  pageId: string;
  userId: string;
}): Promise<WikiDraftDto> {
  await requireWorkspace(params.pageId);
  const existing = await getSharedDraft(params.pageId);
  if (existing) return existing;

  const page = await prisma.wikiPage.findUniqueOrThrow({ where: { id: params.pageId } });
  const contentMarkdown = page.contentMarkdown;
  const contentHash = hashWikiContent(contentMarkdown);

  const draft = await prisma.wikiPageDraft.upsert({
    where: { pageId: params.pageId },
    create: {
      id: randomUUID(),
      pageId: params.pageId,
      contentMarkdown,
      draftVersion: 1,
      basePublishedVersion: page.versionNumber,
      contentHash,
      status: WikiPageDraftStatus.ACTIVE,
      createdByUserId: params.userId,
      lastEditedByUserId: params.userId,
    },
    update: {
      // If previous was PUBLISHED_RESOLVED/DISCARDED, reactivate from published
      contentMarkdown,
      draftVersion: 1,
      basePublishedVersion: page.versionNumber,
      contentHash,
      status: WikiPageDraftStatus.ACTIVE,
      lastEditedByUserId: params.userId,
    },
  });

  return {
    pageId: draft.pageId,
    contentMarkdown: draft.contentMarkdown,
    draftVersion: draft.draftVersion,
    basePublishedVersion: draft.basePublishedVersion,
    contentHash: draft.contentHash,
    status: draft.status,
    lastEditedByUserId: draft.lastEditedByUserId,
    updatedAt: draft.updatedAt.toISOString(),
    publishedVersion: page.versionNumber,
    hasUnpublishedDraft: true,
  };
}

export async function updateSharedDraft(params: {
  pageId: string;
  userId: string;
  contentMarkdown: string;
  expectedDraftVersion: number;
  sessionId: string;
  fencingToken: number;
  idempotencyKey?: string;
}): Promise<WikiDraftDto | { noop: true; draft: WikiDraftDto }> {
  await assertValidLeaseFence({
    pageId: params.pageId,
    userId: params.userId,
    sessionId: params.sessionId,
    fencingToken: params.fencingToken,
  });

  const body = validateMarkdown(params.contentMarkdown);
  const contentHash = hashWikiContent(body);

  const page = await prisma.wikiPage.findUniqueOrThrow({
    where: { id: params.pageId },
    select: { versionNumber: true },
  });

  let draft = await prisma.wikiPageDraft.findUnique({ where: { pageId: params.pageId } });
  if (!draft || draft.status !== WikiPageDraftStatus.ACTIVE) {
    draft = await prisma.wikiPageDraft.upsert({
      where: { pageId: params.pageId },
      create: {
        id: randomUUID(),
        pageId: params.pageId,
        contentMarkdown: body,
        draftVersion: 1,
        basePublishedVersion: page.versionNumber,
        contentHash,
        status: WikiPageDraftStatus.ACTIVE,
        createdByUserId: params.userId,
        lastEditedByUserId: params.userId,
      },
      update: {
        contentMarkdown: body,
        draftVersion: 1,
        basePublishedVersion: page.versionNumber,
        contentHash,
        status: WikiPageDraftStatus.ACTIVE,
        lastEditedByUserId: params.userId,
      },
    });
    const dto = await getSharedDraft(params.pageId);
    return dto!;
  }

  if (draft.draftVersion !== params.expectedDraftVersion) {
    throw new WikiVersionConflictError();
  }

  if (draft.contentHash === contentHash) {
    const dto = await getSharedDraft(params.pageId);
    return { noop: true, draft: dto! };
  }

  const updated = await prisma.wikiPageDraft.updateMany({
    where: {
      pageId: params.pageId,
      draftVersion: params.expectedDraftVersion,
      status: WikiPageDraftStatus.ACTIVE,
    },
    data: {
      contentMarkdown: body,
      contentHash,
      draftVersion: { increment: 1 },
      lastEditedByUserId: params.userId,
    },
  });
  if (updated.count === 0) throw new WikiVersionConflictError();

  const dto = await getSharedDraft(params.pageId);
  return dto!;
}

export async function discardSharedDraft(params: {
  pageId: string;
  userId: string;
  sessionId: string;
  fencingToken: number;
}): Promise<void> {
  await assertValidLeaseFence({
    pageId: params.pageId,
    userId: params.userId,
    sessionId: params.sessionId,
    fencingToken: params.fencingToken,
  });
  await prisma.wikiPageDraft.updateMany({
    where: { pageId: params.pageId, status: WikiPageDraftStatus.ACTIVE },
    data: { status: WikiPageDraftStatus.DISCARDED },
  });
}

export async function publishSharedDraft(params: {
  pageId: string;
  userId: string;
  expectedPublishedVersion: number;
  expectedDraftVersion: number;
  sessionId: string;
  fencingToken: number;
  idempotencyKey?: string;
}): Promise<{ versionNumber: number; contentMarkdown: string }> {
  await assertValidLeaseFence({
    pageId: params.pageId,
    userId: params.userId,
    sessionId: params.sessionId,
    fencingToken: params.fencingToken,
  });

  return prisma.$transaction(async (tx) => {
    const page = await tx.wikiPage.findUniqueOrThrow({ where: { id: params.pageId } });
    if (page.versionNumber !== params.expectedPublishedVersion) {
      throw new WikiVersionConflictError();
    }

    const draft = await tx.wikiPageDraft.findUnique({ where: { pageId: params.pageId } });
    if (!draft || draft.status !== WikiPageDraftStatus.ACTIVE) {
      throw new WikiValidationError('No active draft to publish', 400);
    }
    if (draft.draftVersion !== params.expectedDraftVersion) {
      throw new WikiVersionConflictError();
    }

    const nextVersion = page.versionNumber + 1;
    const body = draft.contentMarkdown;

    // Idempotent: if revision already exists for nextVersion with same hash, treat as success
    const existingRev = await tx.wikiPagePublishedRevision.findUnique({
      where: { pageId_versionNumber: { pageId: params.pageId, versionNumber: nextVersion } },
    });
    if (existingRev && hashWikiContent(existingRev.contentMarkdown) === draft.contentHash) {
      await tx.wikiPageDraft.update({
        where: { pageId: params.pageId },
        data: { status: WikiPageDraftStatus.PUBLISHED_RESOLVED },
      });
      return { versionNumber: nextVersion, contentMarkdown: existingRev.contentMarkdown };
    }

    await tx.wikiPagePublishedRevision.create({
      data: {
        id: randomUUID(),
        pageId: params.pageId,
        versionNumber: nextVersion,
        contentMarkdown: body,
        publishedByUserId: params.userId,
        source: WikiPagePublishedSource.PUBLISH,
      },
    });

    await tx.wikiPage.update({
      where: { id: params.pageId },
      data: {
        contentMarkdown: body,
        versionNumber: nextVersion,
        updatedByUserId: params.userId,
        searchExcerptPlain: buildWikiExcerpt(body),
      },
    });

    await tx.wikiPageDraft.update({
      where: { pageId: params.pageId },
      data: {
        status: WikiPageDraftStatus.PUBLISHED_RESOLVED,
        basePublishedVersion: nextVersion,
      },
    });

    await createWikiPageEvent(tx, {
      wikiPageId: params.pageId,
      type: WikiPageEventType.PAGE_UPDATED,
      actorId: params.userId,
      meta: { source: 'publish', versionNumber: nextVersion },
    });

    const workspaceId = await getWorkspaceIdForPage(params.pageId);
    if (!workspaceId) throw new WikiValidationError('Page workspace not found', 404);
    await commitMentionSideEffects(tx, {
      sourceKind: 'WIKI_PAGE',
      sourceId: params.pageId,
      workspaceId,
      previousMarkdown: page.contentMarkdown,
      nextMarkdown: body,
      actorUserId: params.userId,
    });

    return { versionNumber: nextVersion, contentMarkdown: body };
  });
}

/** MCP / legacy direct publish into published revision stream (Q774.2 / Q774.10). */
export async function publishDirectContent(params: {
  pageId: string;
  userId: string;
  contentMarkdown: string;
  expectedPublishedVersion: number;
  source: 'MCP' | 'PUBLISH';
}): Promise<{ versionNumber: number; contentMarkdown: string }> {
  const body = validateMarkdown(params.contentMarkdown);

  return prisma.$transaction(async (tx) => {
    const page = await tx.wikiPage.findUniqueOrThrow({ where: { id: params.pageId } });
    if (page.versionNumber !== params.expectedPublishedVersion) {
      throw new WikiVersionConflictError();
    }
    const nextVersion = page.versionNumber + 1;

    await tx.wikiPagePublishedRevision.create({
      data: {
        id: randomUUID(),
        pageId: params.pageId,
        versionNumber: nextVersion,
        contentMarkdown: body,
        publishedByUserId: params.userId,
        source:
          params.source === 'MCP' ? WikiPagePublishedSource.MCP : WikiPagePublishedSource.PUBLISH,
      },
    });

    await tx.wikiPage.update({
      where: { id: params.pageId },
      data: {
        contentMarkdown: body,
        versionNumber: nextVersion,
        updatedByUserId: params.userId,
        searchExcerptPlain: buildWikiExcerpt(body),
      },
    });

    const workspaceId = await getWorkspaceIdForPage(params.pageId);
    if (!workspaceId) throw new WikiValidationError('Page workspace not found', 404);
    await commitMentionSideEffects(tx, {
      sourceKind: 'WIKI_PAGE',
      sourceId: params.pageId,
      workspaceId,
      previousMarkdown: page.contentMarkdown,
      nextMarkdown: body,
      actorUserId: params.userId,
    });

    // Do not overwrite ACTIVE shared draft body (Q774.10)
    return { versionNumber: nextVersion, contentMarkdown: body };
  });
}
