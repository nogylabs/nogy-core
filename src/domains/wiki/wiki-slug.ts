import prisma from '../../platform/persistence/prisma.js';

export function slugifyWikiTitle(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
  return base || 'page';
}

export async function allocateUniquePageSlug(
  wikiSpaceId: string,
  title: string,
  excludePageId?: string
): Promise<string> {
  const base = slugifyWikiTitle(title);
  let candidate = base;
  let n = 2;
  for (;;) {
    const existing = await prisma.wikiPage.findFirst({
      where: {
        wikiSpaceId,
        slug: candidate,
        archivedAt: null,
        ...(excludePageId ? { id: { not: excludePageId } } : {}),
      },
      select: { id: true },
    });
    if (!existing) return candidate;
    candidate = `${base}-${n}`;
    n += 1;
  }
}
