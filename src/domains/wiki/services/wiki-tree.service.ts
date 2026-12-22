import prisma from '../../../platform/persistence/prisma.js';
import type { WikiTreeNodeDto } from '../wiki.types.js';

export class WikiTreeCycleError extends Error {
  constructor(message = 'Page cannot be moved under its own descendant') {
    super(message);
    this.name = 'WikiTreeCycleError';
  }
}

type FlatPage = {
  canonicalPath?: string;
  id: string;
  parentPageId: string | null;
  title: string;
  slug: string;
  sortOrder: number;
  versionNumber: number;
  updatedAt: Date;
};

export async function assertNoWikiPageCycle(pageId: string, newParentPageId: string | null): Promise<void> {
  if (!newParentPageId) return;
  if (newParentPageId === pageId) {
    throw new WikiTreeCycleError('Page cannot be its own parent');
  }

  let cursor: string | null = newParentPageId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === pageId) {
      throw new WikiTreeCycleError();
    }
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const parentRow: { parentPageId: string | null } | null = await prisma.wikiPage.findFirst({
      where: { id: cursor, archivedAt: null },
      select: { parentPageId: true },
    });
    if (!parentRow) break;
    cursor = parentRow.parentPageId;
  }
}

export function buildWikiTree(flat: FlatPage[]): WikiTreeNodeDto[] {
  const byParent = new Map<string | null, FlatPage[]>();
  for (const row of flat) {
    const key = row.parentPageId;
    const list = byParent.get(key) ?? [];
    list.push(row);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  }

  const visit = (parentId: string | null): WikiTreeNodeDto[] => {
    const children = byParent.get(parentId) ?? [];
    return children.map((p) => ({
      id: p.id,
      canonicalPath: p.canonicalPath,
      title: p.title,
      slug: p.slug,
      sortOrder: p.sortOrder,
      versionNumber: p.versionNumber,
      updatedAt: p.updatedAt.toISOString(),
      children: visit(p.id),
    }));
  };

  return visit(null);
}

export async function collectWikiPageDescendantIds(
  wikiSpaceId: string,
  rootPageId: string
): Promise<string[]> {
  const flat = await prisma.wikiPage.findMany({
    where: { wikiSpaceId, archivedAt: null },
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
