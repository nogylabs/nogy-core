import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import prisma from '../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { runActivitySearchQuery } from './run-activity-search-query.service.js';
import { buildActivitySearchSnippet } from '../shared/build-search-snippet.js';
import { searchWikiPagesGlobal } from './wiki-fts-engine.service.js';

export const GLOBAL_SEARCH_ACTIVITIES_LIMIT = 5;
export const GLOBAL_SEARCH_WIKI_LIMIT = 5;

export type GlobalSearchActivityHit = {
  id: string;
  canonicalPath: string;
  key: string;
  summary: string;
  snippet: string | null;
  workspace: { id: string; slug: string; name: string };
  activityType: { key: string; name: string; icon: string | null; color: string | null };
  currentStatus: { key: string; name: string; category: string; color: string | null };
};

export type GlobalSearchWikiHit = {
  pageId: string;
  title: string;
  slug: string;
  snippet: string;
  titleMatch: boolean;
  workspace: { id: string; name: string };
};

export type GlobalSearchResult = {
  activities: GlobalSearchActivityHit[];
  wikiPages: GlobalSearchWikiHit[];
};

export async function runGlobalSearch(params: {
  userId: string;
  globalRole?: string;
  q: string;
}): Promise<GlobalSearchResult> {
  const q = params.q.trim();
  const discoverable = await listDiscoverableWorkspaceIds(params.userId, params.globalRole);

  if (discoverable.length === 0 || q.length < 2) {
    return { activities: [], wikiPages: [] };
  }

  const instanceSettings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  const instanceTimezone = instanceSettings?.defaultTimezone || 'UTC';

  const [activityQuery, wikiPages] = await Promise.all([
    runActivitySearchQuery({
      effectiveWorkspaceIds: discoverable,
      q,
      assigneeIds: [],
      reporterIds: [],
      typeKeys: [],
      statusKeys: [],
      statusCategories: [],
      duePreset: null,
      openOnly: false,
      priorityIds: [],
      labels: [],
      customFieldFilters: [],
      instanceTimezone,
      pageSize: GLOBAL_SEARCH_ACTIVITIES_LIMIT,
      sortBy: 'relevance',
      sortOrder: 'desc',
      cursor: null,
    }),
    searchWikiPagesGlobal({
      workspaceIds: discoverable,
      q,
      limit: GLOBAL_SEARCH_WIKI_LIMIT,
    }),
  ]);

  const items = activityQuery.items as Array<{
    id: string;
    key: string;
    summary: string;
    workspace: { id: string; slug: string; name: string };
    activityType: { key: string; name: string; icon: string | null; color: string | null };
    currentStatus: { key: string; name: string; category: string; color: string | null };
  }>;

  const ids = items.map((a) => a.id);
  const excerptById = new Map<string, string | null>();
  if (ids.length > 0) {
    const excerptRows = await prisma.activity.findMany({
      where: { id: { in: ids } },
      select: { id: true, key: true, summary: true, descriptionSearchExcerpt: true },
    });
    for (const row of excerptRows) {
      excerptById.set(
        row.id,
        buildActivitySearchSnippet(q, row.key, row.summary, row.descriptionSearchExcerpt),
      );
    }
  }

  const activities: GlobalSearchActivityHit[] = items.map((a) => ({
    id: a.id,
    canonicalPath: activityDetailPath(a.workspace.slug, a.key),
    key: a.key,
    summary: a.summary,
    snippet: excerptById.get(a.id) ?? null,
    workspace: a.workspace,
    activityType: a.activityType,
    currentStatus: a.currentStatus,
  }));

  return { activities, wikiPages };
}
