import prisma from '../../../platform/persistence/prisma.js';
import { WikiValidationError } from './wiki-page.service.js';
import { getOrCreateDefaultWikiSpace } from './wiki-space.service.js';

export const WIKI_HOME_TITLE = 'Wiki Home';

export async function findWikiHomePageId(workspaceId: string): Promise<string | null> {
  const space = await getOrCreateDefaultWikiSpace(workspaceId);
  const row = await prisma.wikiPage.findFirst({
    where: { wikiSpaceId: space.id, title: WIKI_HOME_TITLE, archivedAt: null },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  return row?.id ?? null;
}

export function isWikiHomeTitle(title: string): boolean {
  return title.trim() === WIKI_HOME_TITLE;
}

export async function assertPageIsNotWikiHome(pageId: string): Promise<void> {
  const row = await prisma.wikiPage.findFirst({
    where: { id: pageId, archivedAt: null },
    select: { title: true },
  });
  if (row && isWikiHomeTitle(row.title)) {
    throw new WikiValidationError('Wiki Home cannot be moved or archived', 400);
  }
}

/** Move-to-root resolves to Wiki Home page id when available (NG-721 P1). */
export async function resolveWikiParentId(
  workspaceId: string,
  parentPageId: string | null | undefined
): Promise<string | null> {
  if (parentPageId) return parentPageId;
  const homeId = await findWikiHomePageId(workspaceId);
  return homeId;
}
