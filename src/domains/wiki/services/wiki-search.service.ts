import prisma from '../../../platform/persistence/prisma.js';
import { assertWikiView, type WikiActor } from '../wiki-authz.js';
import { stripWikiMarkdownForSnippet } from '../utils/wiki-markdown-strip.js';
import { getOrCreateDefaultWikiSpace } from './wiki-space.service.js';

export type WikiSearchResultItem = {
  pageId: string;
  title: string;
  slug: string;
  snippet: string;
  titleMatch: boolean;
};

const MAX_RESULTS = 50;
const MIN_QUERY_LEN = 2;

export async function searchWikiPages(params: {
  workspaceId: string;
  q: string;
  actor: WikiActor;
}): Promise<WikiSearchResultItem[]> {
  await assertWikiView(params.actor, params.workspaceId);

  const q = params.q.trim();
  if (q.length < MIN_QUERY_LEN) {
    return [];
  }

  const space = await getOrCreateDefaultWikiSpace(params.workspaceId);

  const pages = await prisma.wikiPage.findMany({
    where: {
      wikiSpaceId: space.id,
      deletedAt: null,
      OR: [
        { title: { contains: q, mode: 'insensitive' } },
        { contentMarkdown: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: {
      id: true,
      title: true,
      slug: true,
      contentMarkdown: true,
    },
    take: MAX_RESULTS * 2,
    orderBy: { updatedAt: 'desc' },
  });

  const ranked = pages
    .map((p) => {
      const titleMatch = p.title.toLowerCase().includes(q.toLowerCase());
      const bodyMatch = p.contentMarkdown.toLowerCase().includes(q.toLowerCase());
      return {
        pageId: p.id,
        title: p.title,
        slug: p.slug,
        snippet: stripWikiMarkdownForSnippet(p.contentMarkdown),
        titleMatch,
        score: titleMatch ? 2 : bodyMatch ? 1 : 0,
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, MAX_RESULTS);

  return ranked;
}
