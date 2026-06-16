import prisma from '../../../platform/persistence/prisma.js';
import { auditWikiPageLifecycle } from '../../workspaces/services/archive-audit.service.js';
import { assertWorkspaceArchiveMutationAllowed } from '../../activities/services/activity-archive.service.js';
import {
  archiveWikiAttachmentsForPages,
  restoreWikiAttachmentsForPages,
  softDeleteWikiAttachmentsForPages,
} from './wiki-page.service.js';
import { collectWikiPageDescendantIds } from './wiki-tree.service.js';
import { assertPageIsNotWikiHome } from './wiki-home.service.js';

export class WikiArchiveError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400
  ) {
    super(message);
  }
}

async function loadPage(pageId: string) {
  const row = await prisma.wikiPage.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      title: true,
      parentPageId: true,
      wikiSpaceId: true,
      archivedAt: true,
      wikiSpace: { select: { workspaceId: true } },
    },
  });
  if (!row) throw new WikiArchiveError('Page not found', 404);
  return row;
}

export async function archiveWikiPageSubtree(args: {
  pageId: string;
  actorId: string;
}): Promise<void> {
  const page = await loadPage(args.pageId);
  if (page.archivedAt) throw new WikiArchiveError('Page is already archived', 409);
  await assertPageIsNotWikiHome(args.pageId);
  const workspaceId = page.wikiSpace.workspaceId;
  await assertWorkspaceArchiveMutationAllowed(workspaceId);

  const descendantIds = await collectWikiPageDescendantIds(page.wikiSpaceId, page.id);
  const allIds = [page.id, ...descendantIds.filter((id) => id !== page.id)];
  const now = new Date();

  await archiveWikiAttachmentsForPages(allIds);
  await prisma.$transaction(async (tx) => {
    await tx.wikiPage.updateMany({
      where: { id: { in: allIds }, archivedAt: null },
      data: { archivedAt: now, archivedByUserId: args.actorId },
    });
    await auditWikiPageLifecycle(tx, 'WIKI_PAGE_ARCHIVED', {
      pageId: page.id,
      workspaceId,
      actorId: args.actorId,
      title: page.title,
    });
  });
}

async function collectArchivedDescendantIds(wikiSpaceId: string, rootPageId: string): Promise<string[]> {
  const flat = await prisma.wikiPage.findMany({
    where: { wikiSpaceId, archivedAt: { not: null } },
    select: { id: true, parentPageId: true },
  });
  const childrenByParent = new Map<string, string[]>();
  for (const row of flat) {
    if (!row.parentPageId) continue;
    const list = childrenByParent.get(row.parentPageId) ?? [];
    list.push(row.id);
    childrenByParent.set(row.parentPageId, list);
  }
  const out: string[] = [];
  const stack = [rootPageId];
  while (stack.length) {
    const id = stack.pop()!;
    const kids = childrenByParent.get(id) ?? [];
    for (const kid of kids) {
      out.push(kid);
      stack.push(kid);
    }
  }
  return out;
}

export async function restoreWikiPage(args: {
  pageId: string;
  actorId: string;
}): Promise<void> {
  const page = await loadPage(args.pageId);
  if (!page.archivedAt) throw new WikiArchiveError('Page is not archived', 409);
  const workspaceId = page.wikiSpace.workspaceId;
  await assertWorkspaceArchiveMutationAllowed(workspaceId);

  let targetParentId = page.parentPageId;
  if (targetParentId) {
    const parent = await prisma.wikiPage.findUnique({
      where: { id: targetParentId },
      select: { id: true, archivedAt: true },
    });
    if (!parent) {
      targetParentId = null;
    } else if (parent.archivedAt) {
      const archivedSubtreeIds = await collectArchivedDescendantIds(page.wikiSpaceId, page.id);
      const idsToRestore = [page.id, ...archivedSubtreeIds];
      await prisma.$transaction(async (tx) => {
        await tx.wikiPage.updateMany({
          where: { id: { in: idsToRestore } },
          data: { archivedAt: null, archivedByUserId: null },
        });
        await auditWikiPageLifecycle(tx, 'WIKI_PAGE_RESTORED', {
          pageId: page.id,
          workspaceId,
          actorId: args.actorId,
          title: page.title,
        });
      });
      await restoreWikiAttachmentsForPages(idsToRestore);
      return;
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.wikiPage.update({
      where: { id: page.id },
      data: { archivedAt: null, archivedByUserId: null, parentPageId: targetParentId },
    });
    await auditWikiPageLifecycle(tx, 'WIKI_PAGE_RESTORED', {
      pageId: page.id,
      workspaceId,
      actorId: args.actorId,
      title: page.title,
    });
  });
  await restoreWikiAttachmentsForPages([page.id]);
}

export async function purgeArchivedWikiPage(args: {
  pageId: string;
  actorId: string;
}): Promise<void> {
  const page = await loadPage(args.pageId);
  if (!page.archivedAt) throw new WikiArchiveError('Only archived wiki pages can be permanently deleted', 403);

  const childCount = await prisma.wikiPage.count({
    where: { parentPageId: page.id, archivedAt: null },
  });
  if (childCount > 0) {
    throw new WikiArchiveError('Page has active child pages and cannot be purged', 409);
  }

  const workspaceId = page.wikiSpace.workspaceId;
  const descendantIds = await collectWikiPageDescendantIds(page.wikiSpaceId, page.id);
  const allIds = [page.id, ...descendantIds];

  await softDeleteWikiAttachmentsForPages(allIds);
  await prisma.$transaction(async (tx) => {
    await auditWikiPageLifecycle(tx, 'WIKI_PAGE_PURGED', {
      pageId: page.id,
      workspaceId,
      actorId: args.actorId,
      title: page.title,
    });
    await tx.entityRelationship.deleteMany({
      where: {
        OR: [
          { sourceType: 'WIKI_PAGE', sourceId: { in: allIds } },
          { targetType: 'WIKI_PAGE', targetId: { in: allIds } },
        ],
      },
    });
    await tx.wikiPage.deleteMany({ where: { id: { in: allIds } } });
  });
}

export async function bulkArchiveWikiPages(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ archived: number; skipped: number }> {
  let archived = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.wikiPage.findFirst({
        where: {
          id,
          archivedAt: null,
          ...(args.workspaceId
            ? { wikiSpace: { workspaceId: args.workspaceId } }
            : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await archiveWikiPageSubtree({ pageId: id, actorId: args.actorId });
      archived += 1;
    } catch {
      skipped += 1;
    }
  }
  return { archived, skipped };
}

export async function bulkRestoreWikiPages(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ restored: number; skipped: number }> {
  let restored = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.wikiPage.findFirst({
        where: {
          id,
          archivedAt: { not: null },
          ...(args.workspaceId
            ? { wikiSpace: { workspaceId: args.workspaceId } }
            : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await restoreWikiPage({ pageId: id, actorId: args.actorId });
      restored += 1;
    } catch {
      skipped += 1;
    }
  }
  return { restored, skipped };
}

export async function bulkPurgeWikiPages(args: {
  ids: string[];
  actorId: string;
  workspaceId?: string;
}): Promise<{ purged: number; skipped: number }> {
  let purged = 0;
  let skipped = 0;
  for (const id of args.ids) {
    try {
      const row = await prisma.wikiPage.findFirst({
        where: {
          id,
          archivedAt: { not: null },
          ...(args.workspaceId
            ? { wikiSpace: { workspaceId: args.workspaceId } }
            : {}),
        },
        select: { id: true },
      });
      if (!row) {
        skipped += 1;
        continue;
      }
      await purgeArchivedWikiPage({ pageId: id, actorId: args.actorId });
      purged += 1;
    } catch {
      skipped += 1;
    }
  }
  return { purged, skipped };
}

export async function getWorkspaceIdForArchivedPage(pageId: string): Promise<string | null> {
  const row = await prisma.wikiPage.findUnique({
    where: { id: pageId },
    select: { wikiSpace: { select: { workspaceId: true } } },
  });
  return row?.wikiSpace.workspaceId ?? null;
}
