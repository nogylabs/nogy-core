import prisma from '../../../platform/persistence/prisma.js';
import { getOrCreateDefaultWikiSpace } from '../../wiki/services/wiki-space.service.js';
import { stripPlainTextForSearch } from '../shared/strip-plain-text-for-search.js';

export function buildActivityExcerpt(description: string | null | undefined): string | null {
  const plain = stripPlainTextForSearch(description);
  return plain.length > 0 ? plain : null;
}

export function buildWikiExcerpt(contentMarkdown: string | null | undefined): string {
  return stripPlainTextForSearch(contentMarkdown);
}

export async function refreshActivityExcerpt(
  activityId: string,
  description?: string | null,
): Promise<void> {
  let desc = description;
  if (desc === undefined) {
    const row = await prisma.activity.findUnique({
      where: { id: activityId },
      select: { description: true },
    });
    desc = row?.description ?? null;
  }
  await prisma.activity.update({
    where: { id: activityId },
    data: { descriptionSearchExcerpt: buildActivityExcerpt(desc) },
  });
}

export async function refreshWikiExcerpt(
  pageId: string,
  contentMarkdown?: string | null,
): Promise<void> {
  let markdown = contentMarkdown;
  if (markdown === undefined) {
    const row = await prisma.wikiPage.findFirst({
      where: { id: pageId, archivedAt: null },
      select: { contentMarkdown: true },
    });
    markdown = row?.contentMarkdown ?? '';
  }
  await prisma.wikiPage.update({
    where: { id: pageId },
    data: { searchExcerptPlain: buildWikiExcerpt(markdown) },
  });
}

export async function reindexWorkspace(workspaceId: string): Promise<{
  activitiesUpdated: number;
  wikiPagesUpdated: number;
}> {
  const activities = await prisma.activity.findMany({
    where: { workspaceId },
    select: { id: true, description: true },
  });

  for (const row of activities) {
    await prisma.activity.update({
      where: { id: row.id },
      data: { descriptionSearchExcerpt: buildActivityExcerpt(row.description) },
    });
  }

  const space = await getOrCreateDefaultWikiSpace(workspaceId);
  const pages = await prisma.wikiPage.findMany({
    where: { wikiSpaceId: space.id, archivedAt: null },
    select: { id: true, contentMarkdown: true },
  });

  for (const page of pages) {
    await prisma.wikiPage.update({
      where: { id: page.id },
      data: { searchExcerptPlain: buildWikiExcerpt(page.contentMarkdown) },
    });
  }

  return { activitiesUpdated: activities.length, wikiPagesUpdated: pages.length };
}

export async function reindexWorkspaces(workspaceIds: string[]): Promise<
  Array<{
    workspaceId: string;
    activitiesUpdated: number;
    wikiPagesUpdated: number;
  }>
> {
  const results = [];
  for (const workspaceId of workspaceIds) {
    const stats = await reindexWorkspace(workspaceId);
    results.push({ workspaceId, ...stats });
  }
  return results;
}

/** Clear FTS excerpt when activity is archived (NG-715). */
export async function clearActivitySearchExcerpt(activityId: string): Promise<void> {
  await prisma.activity.update({
    where: { id: activityId },
    data: { descriptionSearchExcerpt: null },
  });
}
