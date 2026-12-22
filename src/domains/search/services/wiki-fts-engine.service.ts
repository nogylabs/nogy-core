import { wikiPagePath } from '../../../platform/routing/canonical-path.js';
/**
 * NG-605-P2: Wiki FTS Engine — single canonical entrypoint for wiki text search.
 *
 * R605.P2.2 — new wiki text search surfaces MUST use this module.
 */
import { assertWikiView, type WikiActor } from '../../wiki/wiki-authz.js';
import { stripWikiMarkdownForSnippet } from '../../wiki/utils/wiki-markdown-strip.js';
import { getOrCreateDefaultWikiSpace } from '../../wiki/services/wiki-space.service.js';
import { queryWikiPagesWithFts, queryWikiPagesGlobalWithFts } from './activity-fts-search.service.js';
import { trimSnippetAroundMatch } from '../shared/build-search-snippet.js';

export type WikiSearchResultItem = {
  canonicalPath: string;
  pageId: string;
  title: string;
  slug: string;
  snippet: string;
  titleMatch: boolean;
};

export type WikiGlobalSearchResultItem = WikiSearchResultItem & {
  workspace: { id: string; name: string };
};

const MAX_RESULTS = 50;
const MIN_QUERY_LEN = 2;

function mapWikiGlobalRow(
  p: {
    id: string;
    title: string;
    workspaceSlug: string;
    routeCode: string;
    slug: string;
    contentMarkdown: string;
    searchExcerptPlain: string;
    workspaceId: string;
    workspaceName: string;
  },
  q: string,
): WikiGlobalSearchResultItem {
  const qLower = q.toLowerCase();
  const plain = p.searchExcerptPlain || stripWikiMarkdownForSnippet(p.contentMarkdown);
  return {
    pageId: p.id,
    title: p.title,
    canonicalPath: wikiPagePath(p.workspaceSlug, p.title, p.routeCode),
    slug: p.slug,
    snippet: trimSnippetAroundMatch(plain, q),
    titleMatch: p.title.toLowerCase().includes(qLower),
    workspace: { id: p.workspaceId, name: p.workspaceName },
  };
}

/** Workspace wiki sidebar / GET /api/wiki/search. */
export async function searchWikiPagesInWorkspace(params: {
  workspaceId: string;
  q: string;
  actor: WikiActor;
}): Promise<WikiSearchResultItem[]> {
  await assertWikiView(params.actor, params.workspaceId);

  const q = params.q.trim();
  if (q.length < MIN_QUERY_LEN) return [];

  const space = await getOrCreateDefaultWikiSpace(params.workspaceId);
  const rows = await queryWikiPagesWithFts(space.id, q, MAX_RESULTS);
  const qLower = q.toLowerCase();
  return rows.map((p) => ({
    pageId: p.id,
    title: p.title,
    canonicalPath: wikiPagePath(p.workspaceSlug, p.title, p.routeCode),
    slug: p.slug,
    snippet: trimSnippetAroundMatch(
      p.searchExcerptPlain || stripWikiMarkdownForSnippet(p.contentMarkdown),
      q,
    ),
    titleMatch: p.title.toLowerCase().includes(qLower),
  }));
}

/** Cross-workspace wiki hits (global quick-find). */
export async function searchWikiPagesGlobal(params: {
  workspaceIds: string[];
  q: string;
  limit: number;
}): Promise<WikiGlobalSearchResultItem[]> {
  const q = params.q.trim();
  if (q.length < MIN_QUERY_LEN || params.workspaceIds.length === 0) return [];

  const limit = Math.min(50, Math.max(1, params.limit));
  const rows = await queryWikiPagesGlobalWithFts(params.workspaceIds, q, limit);
  return rows.map((p) => mapWikiGlobalRow(p, q));
}
