import { wikiPagePath } from '../../../platform/routing/canonical-path.js';
import { randomUUID } from 'crypto';
import {
  StoredFileOwnerType,
  StoredFileKind,
  WikiPageEventType,
  WikiPagePublishedSource,
} from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';
import { WIKI_MAX_MARKDOWN_BYTES, WIKI_MAX_TITLE_LENGTH } from '../wiki.constants.js';
import { normalizeWikiMarkdown } from '../wiki-normalize-markdown.js';
import { allocateUniquePageSlug } from '../wiki-slug.js';
import type { WikiPageDto, WikiReorderItem, WikiTreeNodeDto } from '../wiki.types.js';
import { isWikiDraftLifecycleEnabled } from '../wiki-draft-config.js';
import {
  assertNoWikiPageCycle,
  buildWikiTree,
  collectWikiPageDescendantIds,
  WikiTreeCycleError,
} from './wiki-tree.service.js';
import {
  assertPageIsNotWikiHome,
  resolveWikiParentId,
  WIKI_HOME_TITLE,
} from './wiki-home.service.js';
import { getOrCreateDefaultWikiSpace, resolveWorkspaceIdForWikiSpace } from './wiki-space.service.js';
import {
  restoreWikiPreviewBlobsForFileIds,
  softDeleteWikiPreviewBlobsForFileIds,
} from './wiki-attachment.service.js';
import { createWikiPageEvent, getWikiPageTitlePath } from './wiki-page-history.service.js';
import {
  commitMentionSideEffects,
  MentionValidationError,
} from '../../mentions/services/mention-commit.service.js';

const WIKI_ATTACHMENT_ID_IN_MARKDOWN =
  /\/api\/wiki\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//gi;

export function extractWikiAttachmentIdsFromMarkdown(markdown: string): string[] {
  const ids = new Set<string>();
  const re = new RegExp(WIKI_ATTACHMENT_ID_IN_MARKDOWN.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    ids.add(match[1]!);
  }
  return [...ids];
}
import { buildWikiExcerpt } from '../../search/services/search-document.service.js';

export class WikiVersionConflictError extends Error {
  statusCode = 409;
  code = 'VERSION_CONFLICT';
  constructor() {
    super('Page was modified by another user');
    this.name = 'WikiVersionConflictError';
  }
}

export class WikiValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WikiValidationError';
    this.statusCode = statusCode;
  }
}

function mapUserLite(u: { id: string; email: string | null; fullName: string | null }) {
  return { id: u.id, email: u.email, fullName: u.fullName };
}

function validateTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new WikiValidationError('Title is required');
  if (t.length > WIKI_MAX_TITLE_LENGTH) {
    throw new WikiValidationError(`Title must be at most ${WIKI_MAX_TITLE_LENGTH} characters`);
  }
  return t;
}

function validateMarkdown(content: string | undefined): string {
  const body = normalizeWikiMarkdown(content ?? '');
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > WIKI_MAX_MARKDOWN_BYTES) {
    throw new WikiValidationError('Content exceeds 1 MiB limit', 413);
  }
  return body;
}

const pageSelect = {
  id: true,
  wikiSpaceId: true,
  parentPageId: true,
  routeCode: true,
  title: true,
  slug: true,
  contentMarkdown: true,
  versionNumber: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, email: true, fullName: true } },
  updatedBy: { select: { id: true, email: true, fullName: true } },
  wikiSpace: { select: { workspaceId: true, workspace: { select: { slug: true } } } },
  archivedAt: true,
} as const;

function toPageDto(row: {
  id: string;
  wikiSpaceId: string;
  parentPageId: string | null;
  routeCode: string;
  title: string;
  slug: string;
  contentMarkdown: string;
  versionNumber: number;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy: { id: string; email: string | null; fullName: string | null };
  updatedBy: { id: string; email: string | null; fullName: string | null };
  wikiSpace: { workspaceId: string; workspace: { slug: string } };
  archivedAt?: Date | null;
}): WikiPageDto {
  return {
    id: row.id,
    wikiSpaceId: row.wikiSpaceId,
    workspaceId: row.wikiSpace.workspaceId,
    parentPageId: row.parentPageId,
    canonicalPath: wikiPagePath(row.wikiSpace.workspace.slug, row.title, row.routeCode),
    title: row.title,
    slug: row.slug,
    contentMarkdown: row.contentMarkdown,
    versionNumber: row.versionNumber,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdBy: mapUserLite(row.createdBy),
    updatedBy: mapUserLite(row.updatedBy),
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

const WIKI_HOME_MARKDOWN = `# Welcome to the Project Wiki

This wiki contains documentation for your workspace.

## Quick start

- Use the sidebar to browse pages
- Search pages from the sidebar field
- Select **Edit page** to update content

---

> **Tip:** Attach files from the paperclip panel when viewing or editing a page.`;

/** Creates the default root page when a workspace wiki has no pages (NG-514 Q1.1). */
export async function ensureWikiHomePage(
  workspaceId: string,
  userId: string
): Promise<WikiPageDto | null> {
  const space = await getOrCreateDefaultWikiSpace(workspaceId);
  const count = await prisma.wikiPage.count({
    where: { wikiSpaceId: space.id, archivedAt: null },
  });
  if (count > 0) return null;

  return (await createWikiPage({
    workspaceId,
    userId,
    parentPageId: null,
    title: WIKI_HOME_TITLE,
    contentMarkdown: WIKI_HOME_MARKDOWN,
  })).page;
}

export async function getWikiTreeForWorkspace(workspaceId: string): Promise<WikiTreeNodeDto[]> {
  const space = await getOrCreateDefaultWikiSpace(workspaceId);
  const pages = await prisma.wikiPage.findMany({
    where: { wikiSpaceId: space.id, archivedAt: null },
    select: {
      id: true,
      parentPageId: true,
      wikiSpace: { select: { workspace: { select: { slug: true } } } },
      routeCode: true,
      title: true,
      slug: true,
      sortOrder: true,
      versionNumber: true,
      updatedAt: true,
    },
  });
  return buildWikiTree(pages.map((row) => ({
    ...row,
    canonicalPath: wikiPagePath(row.wikiSpace.workspace.slug, row.title, row.routeCode),
  })));
}

export async function getWikiPageById(pageId: string): Promise<WikiPageDto | null> {
  const row = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: pageSelect,
  });
  return row ? toPageDto(row) : null;
}

export type WikiPageRefDto = {
  id: string;
  title: string;
  slug: string;
  parentPageId: string | null;
  sortOrder: number;
  versionNumber: number;
  updatedAt: string;
};

const wikiPageRefSelect = {
  id: true,
  title: true,
  slug: true,
  parentPageId: true,
  sortOrder: true,
  versionNumber: true,
  updatedAt: true,
} as const;

function toWikiPageRef(row: {
  id: string;
  title: string;
  slug: string;
  parentPageId: string | null;
  sortOrder: number;
  versionNumber: number;
  updatedAt: Date;
}): WikiPageRefDto {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    parentPageId: row.parentPageId,
    sortOrder: row.sortOrder,
    versionNumber: row.versionNumber,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Parent page ref for a page, or null when the page is at the wiki root (NG-724-P11). */
export async function getWikiPageParent(pageId: string): Promise<WikiPageRefDto | null> {
  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: { parentPageId: true },
  });
  if (!page?.parentPageId) return null;
  const parent = await prisma.wikiPage.findFirst({
    where: { id: page.parentPageId, archivedAt: null },
    select: wikiPageRefSelect,
  });
  return parent ? toWikiPageRef(parent) : null;
}

/** Direct (non-archived) children of a page, ordered by sortOrder (NG-724-P11). */
export async function getWikiPageChildren(pageId: string): Promise<WikiPageRefDto[]> {
  const rows = await prisma.wikiPage.findMany({
    where: { parentPageId: pageId, archivedAt: null },
    select: wikiPageRefSelect,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toWikiPageRef);
}

/** Includes archived pages — for callers with VIEW_ARCHIVE (NG-715-P20). */
export async function getWikiPageByIdIncludingArchived(pageId: string): Promise<WikiPageDto | null> {
  const row = await prisma.wikiPage.findFirst({
    where: { id: pageId },
    select: pageSelect,
  });
  return row ? toPageDto(row) : null;
}

export async function createWikiPage(params: {
  workspaceId: string;
  userId: string;
  parentPageId?: string | null;
  title: string;
  contentMarkdown?: string;
  externalSource?: string | null;
  externalRequestId?: string | null;
}): Promise<{ page: WikiPageDto; idempotent: boolean }> {
  const space = await getOrCreateDefaultWikiSpace(params.workspaceId);
  const title = validateTitle(params.title);
  const contentMarkdown = validateMarkdown(params.contentMarkdown);
  const externalSource = params.externalSource?.trim() || null;
  const externalRequestId = params.externalRequestId?.trim() || null;

  if ((externalSource && !externalRequestId) || (!externalSource && externalRequestId)) {
    throw new WikiValidationError('externalSource and externalRequestId must both be provided or both omitted');
  }

  if (externalSource && externalRequestId) {
    const existing = await prisma.wikiPage.findFirst({
      where: { wikiSpaceId: space.id, externalSource, externalRequestId, archivedAt: null },
      select: pageSelect,
    });
    if (existing) {
      return { page: toPageDto(existing), idempotent: true };
    }
  }

  let parentPageId: string | null = params.parentPageId ?? null;
  if (parentPageId) {
    const parent = await prisma.wikiPage.findFirst({
      where: { id: parentPageId, wikiSpaceId: space.id, archivedAt: null },
      select: { id: true },
    });
    if (!parent) throw new WikiValidationError('Parent page not found');
  }

  const slug = await allocateUniquePageSlug(space.id, title);
  const maxSort = await prisma.wikiPage.aggregate({
    where: { wikiSpaceId: space.id, parentPageId, archivedAt: null },
    _max: { sortOrder: true },
  });
  const sortOrder = (maxSort._max.sortOrder ?? -1) + 1;

  const created = await prisma.$transaction(async (tx) => {
    const routed = await allocateRoutedIdentity(tx.wikiPage);
    const row = await tx.wikiPage.create({
      data: {
        id: routed.id,
        routeCode: routed.routeCode,
        wikiSpaceId: space.id,
        parentPageId,
        title,
        slug,
        contentMarkdown,
        searchExcerptPlain: buildWikiExcerpt(contentMarkdown),
        sortOrder,
        createdByUserId: params.userId,
        updatedByUserId: params.userId,
        externalSource,
        externalRequestId,
      },
      select: pageSelect,
    });
    await createWikiPageEvent(tx, {
      wikiPageId: row.id,
      type: WikiPageEventType.PAGE_CREATED,
      actorId: params.userId,
    });
    return row;
  });
  return { page: toPageDto(created), idempotent: false };
}

export async function updateWikiPage(params: {
  pageId: string;
  userId: string;
  lastKnownVersionNumber: number;
  title?: string;
  contentMarkdown?: string;
  parentPageId?: string | null;
  allowReparent: boolean;
}): Promise<WikiPageDto> {
  const existing = await prisma.wikiPage.findFirst({
    where: { id: params.pageId, archivedAt: null },
    select: {
      id: true,
      wikiSpaceId: true,
      versionNumber: true,
      title: true,
      contentMarkdown: true,
      parentPageId: true,
      wikiSpace: { select: { workspaceId: true } },
    },
  });
  if (!existing) throw new WikiValidationError('Page not found', 404);

  if (params.lastKnownVersionNumber !== existing.versionNumber) {
    throw new WikiVersionConflictError();
  }

  const data: {
    title?: string;
    slug?: string;
    contentMarkdown?: string;
    searchExcerptPlain?: string;
    parentPageId?: string | null;
    updatedByUserId: string;
    versionNumber: { increment: number };
  } = {
    updatedByUserId: params.userId,
    versionNumber: { increment: 1 },
  };

  if (params.title !== undefined) {
    data.title = validateTitle(params.title);
    data.slug = await allocateUniquePageSlug(existing.wikiSpaceId, data.title, existing.id);
  }

  if (params.contentMarkdown !== undefined) {
    data.contentMarkdown = validateMarkdown(params.contentMarkdown);
    data.searchExcerptPlain = buildWikiExcerpt(data.contentMarkdown);
  }

  let resolvedParent: string | null | undefined;
  if (params.parentPageId !== undefined) {
    if (!params.allowReparent && params.parentPageId !== existing.parentPageId) {
      throw new WikiValidationError('Reparent requires manage wiki permission', 403);
    }
    await assertPageIsNotWikiHome(existing.id);
    const workspaceId = existing.wikiSpace.workspaceId;
    resolvedParent = await resolveWikiParentId(workspaceId, params.parentPageId);
    if (resolvedParent) {
      const parent = await prisma.wikiPage.findFirst({
        where: { id: resolvedParent, wikiSpaceId: existing.wikiSpaceId, archivedAt: null },
        select: { id: true },
      });
      if (!parent) throw new WikiValidationError('Parent page not found');
    }
    await assertNoWikiPageCycle(existing.id, resolvedParent);
    data.parentPageId = resolvedParent;
  }

  const titleChanged = params.title !== undefined && data.title !== undefined && data.title !== existing.title;
  const contentChanged =
    params.contentMarkdown !== undefined &&
    data.contentMarkdown !== undefined &&
    data.contentMarkdown !== existing.contentMarkdown;
  const parentChanged =
    params.parentPageId !== undefined && resolvedParent !== undefined && resolvedParent !== existing.parentPageId;

  let oldParentPath: string | undefined;
  let newParentPath: string | undefined;
  if (parentChanged) {
    oldParentPath = await getWikiPageTitlePath(existing.parentPageId, existing.wikiSpaceId);
    newParentPath = await getWikiPageTitlePath(resolvedParent ?? null, existing.wikiSpaceId);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.wikiPage.update({
      where: { id: existing.id },
      data,
      select: pageSelect,
    });

    if (titleChanged) {
      await createWikiPageEvent(tx, {
        wikiPageId: existing.id,
        type: WikiPageEventType.PAGE_RENAMED,
        actorId: params.userId,
        fromValue: existing.title,
        toValue: data.title,
      });
    }
    if (contentChanged) {
      await createWikiPageEvent(tx, {
        wikiPageId: existing.id,
        type: WikiPageEventType.PAGE_UPDATED,
        actorId: params.userId,
      });
      // NG-774 — legacy PUT / MCP direct publish also records immutable revision (Q774.2)
      if (isWikiDraftLifecycleEnabled() && data.contentMarkdown !== undefined) {
        await tx.wikiPagePublishedRevision.create({
          data: {
            id: randomUUID(),
            pageId: existing.id,
            versionNumber: existing.versionNumber + 1,
            contentMarkdown: data.contentMarkdown,
            publishedByUserId: params.userId,
            source: WikiPagePublishedSource.MCP,
          },
        });
      }
      // NG-788-P1 — committed wiki markdown only (never draft autosave)
      await commitMentionSideEffects(tx, {
        sourceKind: 'WIKI_PAGE',
        sourceId: existing.id,
        workspaceId: existing.wikiSpace.workspaceId,
        previousMarkdown: existing.contentMarkdown,
        nextMarkdown: data.contentMarkdown,
        actorUserId: params.userId,
      });
    }
    if (parentChanged) {
      await createWikiPageEvent(tx, {
        wikiPageId: existing.id,
        type: WikiPageEventType.PARENT_CHANGED,
        actorId: params.userId,
        fromValue: oldParentPath,
        toValue: newParentPath,
      });
    }

    return row;
  });
  return toPageDto(updated);
}

export async function reorderWikiPages(params: {
  workspaceId: string;
  items: WikiReorderItem[];
}): Promise<void> {
  const space = await getOrCreateDefaultWikiSpace(params.workspaceId);
  const ids = params.items.map((i) => i.id);

  const pages = await prisma.wikiPage.findMany({
    where: { id: { in: ids }, wikiSpaceId: space.id, archivedAt: null },
    select: { id: true },
  });
  if (pages.length !== ids.length) {
    throw new WikiValidationError('One or more pages not found in this workspace wiki');
  }

  const resolvedParents = new Map<string, string | null>();
  for (const item of params.items) {
    await assertPageIsNotWikiHome(item.id);
    const parentPageId = await resolveWikiParentId(params.workspaceId, item.parentPageId ?? null);
    resolvedParents.set(item.id, parentPageId);
    await assertNoWikiPageCycle(item.id, parentPageId);
  }

  await prisma.$transaction(
    params.items.map((item) =>
      prisma.wikiPage.update({
        where: { id: item.id },
        data: {
          sortOrder: item.sortOrder,
          parentPageId: resolvedParents.get(item.id) ?? null,
        },
      })
    )
  );
}

/** Reversible archive — soft-delete files, keep page↔file links (NGB-052). */
export async function archiveWikiAttachmentsForPages(pageIds: string[]): Promise<void> {
  if (pageIds.length === 0) return;
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.WIKI_PAGE,
      ownerId: { in: pageIds },
      kind: StoredFileKind.WIKI_ATTACHMENT,
    },
    select: { fileId: true },
  });
  if (links.length === 0) return;

  const fileIds = [...new Set(links.map((l) => l.fileId))];
  const now = new Date();
  await prisma.storedFile.updateMany({
    where: { id: { in: fileIds }, deletedAt: null },
    data: { deletedAt: now },
  });
  await softDeleteWikiPreviewBlobsForFileIds(fileIds, now);
}

/** Permanent delete / purge — remove links and soft-delete files. */
export async function softDeleteWikiAttachmentsForPages(pageIds: string[]): Promise<void> {
  if (pageIds.length === 0) return;
  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.WIKI_PAGE,
      ownerId: { in: pageIds },
      kind: StoredFileKind.WIKI_ATTACHMENT,
    },
    select: { id: true, fileId: true },
  });
  if (links.length === 0) return;

  const fileIds = [...new Set(links.map((l) => l.fileId))];
  const now = new Date();
  await prisma.$transaction([
    prisma.storedFileLink.deleteMany({ where: { id: { in: links.map((l) => l.id) } } }),
    prisma.storedFile.updateMany({
      where: { id: { in: fileIds } },
      data: { deletedAt: now },
    }),
  ]);
  await softDeleteWikiPreviewBlobsForFileIds(fileIds, now);
}

/** Restore attachments after wiki page archive restore (NGB-052). */
export async function restoreWikiAttachmentsForPages(pageIds: string[]): Promise<void> {
  if (pageIds.length === 0) return;

  const pages = await prisma.wikiPage.findMany({
    where: { id: { in: pageIds } },
    select: { id: true, contentMarkdown: true },
  });

  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.WIKI_PAGE,
      ownerId: { in: pageIds },
      kind: StoredFileKind.WIKI_ATTACHMENT,
    },
    select: { fileId: true, ownerId: true },
  });

  const fileIds = new Set<string>(links.map((l) => l.fileId));
  for (const page of pages) {
    for (const id of extractWikiAttachmentIdsFromMarkdown(page.contentMarkdown)) {
      fileIds.add(id);
    }
  }
  if (fileIds.size === 0) return;

  const fileIdList = [...fileIds];
  await prisma.storedFile.updateMany({
    where: { id: { in: fileIdList } },
    data: { deletedAt: null },
  });
  await restoreWikiPreviewBlobsForFileIds(fileIdList);

  const existingLinkKeys = new Set(links.map((l) => `${l.ownerId}:${l.fileId}`));
  const linkCreates: {
    fileId: string;
    ownerId: string;
    ownerType: StoredFileOwnerType;
    kind: StoredFileKind;
  }[] = [];

  for (const page of pages) {
    for (const fileId of extractWikiAttachmentIdsFromMarkdown(page.contentMarkdown)) {
      const key = `${page.id}:${fileId}`;
      if (existingLinkKeys.has(key)) continue;
      const file = await prisma.storedFile.findFirst({
        where: { id: fileId },
        select: { id: true },
      });
      if (!file) continue;
      existingLinkKeys.add(key);
      linkCreates.push({
        fileId,
        ownerId: page.id,
        ownerType: StoredFileOwnerType.WIKI_PAGE,
        kind: StoredFileKind.WIKI_ATTACHMENT,
      });
    }
  }

  if (linkCreates.length > 0) {
    await prisma.storedFileLink.createMany({ data: linkCreates, skipDuplicates: true });
  }
}

export async function softDeleteWikiPageSubtree(pageId: string, actorId?: string): Promise<void> {
  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: { id: true, wikiSpaceId: true },
  });
  if (!page) throw new WikiValidationError('Page not found', 404);

  const descendantIds = await collectWikiPageDescendantIds(page.wikiSpaceId, page.id);
  const allIds = [page.id, ...descendantIds];
  const now = new Date();

  await archiveWikiAttachmentsForPages(allIds);
  await prisma.wikiPage.updateMany({
    where: { id: { in: allIds } },
    data: {
      archivedAt: now,
      ...(actorId ? { archivedByUserId: actorId } : {}),
    },
  });
}

export async function duplicateWikiPage(params: {
  pageId: string;
  userId: string;
}): Promise<WikiPageDto> {
  const source = await getWikiPageById(params.pageId);
  if (!source) throw new WikiValidationError('Page not found', 404);

  let copyTitle = `${source.title} (copy)`;
  const slugTaken = await prisma.wikiPage.findFirst({
    where: {
      wikiSpaceId: source.wikiSpaceId,
      parentPageId: source.parentPageId,
      archivedAt: null,
      title: copyTitle,
    },
    select: { id: true },
  });
  if (slugTaken) {
    copyTitle = `${source.title} (copy ${Date.now().toString(36).slice(-4)})`;
  }

  return (await createWikiPage({
    workspaceId: source.workspaceId,
    userId: params.userId,
    parentPageId: source.parentPageId,
    title: copyTitle,
    contentMarkdown: source.contentMarkdown,
  })).page;
}

/**
 * NG-726-P19 — move a wiki page (and descendants) to a parent in the same or another workspace.
 */
export async function moveWikiPage(params: {
  pageId: string;
  userId: string;
  targetWorkspaceId: string;
  parentPageId?: string | null;
}): Promise<WikiPageDto> {
  await assertPageIsNotWikiHome(params.pageId);

  const existing = await prisma.wikiPage.findFirst({
    where: { id: params.pageId, archivedAt: null },
    select: {
      id: true,
      title: true,
      wikiSpaceId: true,
      parentPageId: true,
      versionNumber: true,
      wikiSpace: { select: { workspaceId: true } },
    },
  });
  if (!existing) throw new WikiValidationError('Page not found', 404);

  const sourceWorkspaceId = existing.wikiSpace.workspaceId;
  const targetSpace = await getOrCreateDefaultWikiSpace(params.targetWorkspaceId);
  const resolvedParentId = await resolveWikiParentId(
    params.targetWorkspaceId,
    params.parentPageId === undefined ? existing.parentPageId : params.parentPageId,
  );

  if (resolvedParentId) {
    const parent = await prisma.wikiPage.findFirst({
      where: { id: resolvedParentId, wikiSpaceId: targetSpace.id, archivedAt: null },
      select: { id: true },
    });
    if (!parent) {
      throw new WikiValidationError('Parent page not found in destination workspace', 400);
    }
  }

  const descendantIds = await collectWikiPageDescendantIds(existing.wikiSpaceId, existing.id);
  if (resolvedParentId && (resolvedParentId === existing.id || descendantIds.includes(resolvedParentId))) {
    throw new WikiValidationError('Invalid parent: would create a cycle', 400);
  }

  const sameSpace = existing.wikiSpaceId === targetSpace.id;
  const allIds = [existing.id, ...descendantIds];

  if (sameSpace) {
    await assertNoWikiPageCycle(existing.id, resolvedParentId);
    const maxOrder = await prisma.wikiPage.aggregate({
      where: { wikiSpaceId: existing.wikiSpaceId, parentPageId: resolvedParentId, archivedAt: null },
      _max: { sortOrder: true },
    });
    await prisma.$transaction(async (tx) => {
      await tx.wikiPage.update({
        where: { id: existing.id },
        data: {
          parentPageId: resolvedParentId,
          sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
          versionNumber: existing.versionNumber + 1,
          updatedByUserId: params.userId,
        },
      });
      await createWikiPageEvent(tx, {
        wikiPageId: existing.id,
        type: WikiPageEventType.PARENT_CHANGED,
        actorId: params.userId,
        fromValue: { parentPageId: existing.parentPageId },
        toValue: { parentPageId: resolvedParentId },
      });
    });
  } else {
    const pages = await prisma.wikiPage.findMany({
      where: { id: { in: allIds }, archivedAt: null },
      select: { id: true, title: true, slug: true },
    });
    const maxOrder = await prisma.wikiPage.aggregate({
      where: { wikiSpaceId: targetSpace.id, parentPageId: resolvedParentId, archivedAt: null },
      _max: { sortOrder: true },
    });

    await prisma.$transaction(async (tx) => {
      for (const page of pages) {
        const slug = await allocateUniquePageSlug(targetSpace.id, page.title, page.id);
        await tx.wikiPage.update({
          where: { id: page.id },
          data: {
            wikiSpaceId: targetSpace.id,
            slug,
            ...(page.id === existing.id
              ? {
                  parentPageId: resolvedParentId,
                  sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
                  versionNumber: existing.versionNumber + 1,
                  updatedByUserId: params.userId,
                }
              : { updatedByUserId: params.userId }),
          },
        });
      }
      await createWikiPageEvent(tx, {
        wikiPageId: existing.id,
        type: WikiPageEventType.PARENT_CHANGED,
        actorId: params.userId,
        fromValue: {
          workspaceId: sourceWorkspaceId,
          parentPageId: existing.parentPageId,
        },
        toValue: {
          workspaceId: params.targetWorkspaceId,
          parentPageId: resolvedParentId,
        },
      });
    });
  }

  const moved = await getWikiPageById(existing.id);
  if (!moved) throw new WikiValidationError('Page not found after move', 404);
  return moved;
}

export async function getWorkspaceIdForPage(pageId: string): Promise<string | null> {
  const row = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: { wikiSpace: { select: { workspaceId: true } } },
  });
  return row?.wikiSpace.workspaceId ?? null;
}

export { WikiTreeCycleError, resolveWorkspaceIdForWikiSpace };
