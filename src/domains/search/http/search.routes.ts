import { activityDetailPath, workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { decodeCursor } from '../shared/cursor.js';
import { enrichActivityCardMetadata } from '../shared/activity-card-metadata.js';
import {
  clampPageSize,
  parseCsv,
  parseDuePreset,
  parseOpenOnly,
  parsePipeList,
  parseSort,
  parseStatusCategories,
} from '../shared/query-params.js';
import { resolveAssigneeReporterFiltersFromRequest } from '../shared/resolve-viewer-user-filter-ids.js';
import { activitiesToCsv, normalizeExportColumns, normalizeExportIds } from '../shared/export-csv.js';
import { activityRowSelect } from '../shared/activity-row-select.js';
import { fetchSearchOptionsUsersForWorkspaces } from '../shared/search-options-users.js';
import { runActivitySearchQuery } from '../services/run-activity-search-query.service.js';
import { resolveViewableWorkspaceIds } from '../services/resolve-viewable-workspace-ids.js';
import { runWikiSearchQuery } from '../services/run-wiki-search-query.service.js';
import { runWhiteboardSearchQuery } from '../services/run-whiteboard-search-query.service.js';
import {
  clampKnowledgePageSize,
  decodeKnowledgeCursor,
  parseKnowledgeQuery,
  parseKnowledgeSort,
  parseKnowledgeWorkspaceId,
} from '../shared/knowledge-search-params.js';
import { reindexWorkspaces } from '../services/search-document.service.js';
import {
  collectReporterAssigneeIds,
  enrichActivityListRows,
  loadAvatarMetaByUserIds,
} from '../../identity/user-avatar-enrichment.service.js';
import { withColumnFieldDisplays } from '../../activities/services/column-field-displays.js';
import {
  isSearchFilterableFieldType,
  parseFieldFilterParam,
  SEARCH_FILTERABLE_FIELD_TYPES,
  type CustomFieldFilter,
} from '../shared/field-filters.js';

const router = Router();

// NG-089: search workspace scope matches `listDiscoverableWorkspaceIds` (same as lists / home / query).

// GET /api/search/options
router.get('/options', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const scopeIds = parseCsv(req.query.workspaceIds);
    const allowed = new Set(discoverable);
    const workspaceScope =
      scopeIds.length > 0 ? scopeIds.filter((id) => allowed.has(id)) : discoverable;

    const [workspaces, users, statuses, allTypes, priorities, filterFields, labelRows] = await Promise.all([
      workspaceScope.length
        ? prisma.workspace.findMany({
            where: { id: { in: workspaceScope } },
            select: { id: true, slug: true, name: true, type: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
      workspaceScope.length ? fetchSearchOptionsUsersForWorkspaces(workspaceScope) : Promise.resolve([]),
      prisma.activityStatus.findMany({
        select: { key: true, name: true, category: true, color: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.activityType.findMany({
        select: { key: true, name: true, icon: true, color: true },
        orderBy: { name: 'asc' },
      }),
      prisma.priorityOption.findMany({
        where: {
          scheme: {
            isActive: true,
            OR: [{ workspaceId: null }, ...(workspaceScope.length ? [{ workspaceId: { in: workspaceScope } }] : [])],
          },
        },
        select: { id: true, key: true, name: true, color: true, weight: true },
        orderBy: [{ weight: 'asc' }, { name: 'asc' }],
        take: 100,
      }),
      prisma.fieldDefinition.findMany({
        where: { type: { in: [...SEARCH_FILTERABLE_FIELD_TYPES] } },
        select: {
          id: true,
          key: true,
          name: true,
          type: true,
          isSystem: true,
          options: {
            orderBy: { orderIndex: 'asc' },
            select: { id: true, key: true, label: true, color: true },
          },
        },
        orderBy: [{ name: 'asc' }],
        take: 100,
      }),
      workspaceScope.length
        ? prisma.$queryRawUnsafe<{ label: string }[]>(
            `SELECT DISTINCT elem AS label
             FROM "Activity" a,
                  LATERAL jsonb_array_elements_text(
                    CASE
                      WHEN a.tags IS NULL THEN '[]'::jsonb
                      WHEN jsonb_typeof(a.tags::jsonb) = 'array' THEN a.tags::jsonb
                      ELSE '[]'::jsonb
                    END
                  ) AS elem
             WHERE a."archivedAt" IS NULL
               AND a."workspaceId"::text = ANY($1::text[])
               AND length(elem) > 0
             ORDER BY 1
             LIMIT 200`,
            workspaceScope,
          )
        : Promise.resolve([] as { label: string }[]),
    ]);

    const typePriority = ['STORY', 'BUG', 'SUB_TASK', 'FEATURE', 'INITIATIVE', 'EPIC', 'THEME'];
    const statusPriority = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'WAITING', 'DONE'];

    const typesSorted = [...allTypes].sort((a, b) => {
      const ai = typePriority.indexOf(a.key);
      const bi = typePriority.indexOf(b.key);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      return a.name.localeCompare(b.name);
    });

    const statusesSorted = [...statuses].sort((a, b) => {
      const ai = statusPriority.indexOf(a.key);
      const bi = statusPriority.indexOf(b.key);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      return a.name.localeCompare(b.name);
    });

    const labels = labelRows.map((r) => r.label).filter(Boolean);

    return res.json({
      workspaces: workspaces.map((w) => ({ ...w, canonicalPath: workspaceScreenPath(w.slug) })),
      users,
      types: typesSorted.slice(0, 20),
      statuses: statusesSorted.slice(0, 20),
      priorities,
      labels,
      filterFields,
      meta: {
        visibility: {
          kind: 'discoverable-workspaces',
          note: 'NG-089: same predicate as workspace lists / activity query / home (OPEN + membership + owner; ARCHIVED excluded)',
        },
        users: { bounded: true, take: 250, policy: 'NG-095-B2: MEMBER|MANAGER+Owner+ADMIN|SYSTEM_ADMIN, tier sort' },
        typesSource: { kind: 'catalogue' },
        moreFields: { kinds: ['labels', 'priority', ...SEARCH_FILTERABLE_FIELD_TYPES], note: 'NG-740' },
      },
    });
  } catch (error) {
    console.error('Search options error:', error);
    return res.status(500).json({ error: 'Failed to load search options' });
  }
});

async function handleKnowledgeSearch(
  req: Parameters<Parameters<typeof router.get>[1]>[0],
  res: Parameters<Parameters<typeof router.get>[1]>[1],
  permission: 'VIEW_WIKI' | 'VIEW_WHITEBOARD',
  run: typeof runWikiSearchQuery | typeof runWhiteboardSearchQuery,
) {
  const userId = (req as any).user.userId as string;
  const globalRole = (req as any).user.globalRole as string | undefined;
  const pageSize = clampKnowledgePageSize(req.query.pageSize);
  const { sortBy, sortOrder } = parseKnowledgeSort(req.query.sort);
  const cursor = decodeKnowledgeCursor(req.query.cursor);
  const workspaceIds = await resolveViewableWorkspaceIds({
    userId,
    globalRole,
    requestedWorkspaceId: parseKnowledgeWorkspaceId(req.query.workspaceIds),
    permission,
  });
  const result = await run({
    workspaceIds,
    q: parseKnowledgeQuery(req.query.q),
    pageSize,
    sortBy,
    sortOrder,
    cursor: cursor && cursor.sortBy === sortBy ? cursor : null,
  });
  return res.json({ ...result, pageSize });
}

// GET /api/search/wiki — NG-726-P6 flat browse. Authorised workspace ids are applied inside the query.
router.get('/wiki', authenticateToken, async (req, res) => {
  try {
    return await handleKnowledgeSearch(req, res, 'VIEW_WIKI', runWikiSearchQuery);
  } catch (error) {
    console.error('Wiki search feed error:', error);
    return res.status(500).json({ error: 'Failed to search wiki pages' });
  }
});

// GET /api/search/whiteboard — NG-726-P6 flat browse. Title and description only.
router.get('/whiteboard', authenticateToken, async (req, res) => {
  try {
    return await handleKnowledgeSearch(req, res, 'VIEW_WHITEBOARD', runWhiteboardSearchQuery);
  } catch (error) {
    console.error('Whiteboard search feed error:', error);
    return res.status(500).json({ error: 'Failed to search whiteboards' });
  }
});

// GET /api/search
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const pageSize = clampPageSize(req.query.pageSize, 50);
    const { sortBy, sortOrder } = parseSort(req.query.sort);

    const filterWorkspaceIds = parseCsv(req.query.workspaceIds);
    const statusKeys = parseCsv(req.query.statusKeys);
    const statusCategoryQuery = parseStatusCategories(req.query.statusCategories);
    if (statusCategoryQuery.invalid.length > 0) {
      return res.status(400).json({ error: 'Invalid statusCategories' });
    }
    const typeKeys = parseCsv(req.query.typeKeys);
    const duePreset = parseDuePreset(req.query.duePreset);
    const openOnly = parseOpenOnly(req.query.openOnly);
    const priorityIds = parseCsv(req.query.priorityIds);
    const labels = parsePipeList(req.query.labels);
    const { assigneeIds, reporterIds } = resolveAssigneeReporterFiltersFromRequest(req, userId);
    const parsedFf = parseFieldFilterParam(req.query.ff);

    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const allowed = new Set(discoverable);
    const effectiveWorkspaceIds =
      filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;

    if (effectiveWorkspaceIds.length === 0) {
      return res.json({
        items: [],
        nextCursor: null,
        pageSize,
        totalCount: 0,
      });
    }

    let customFieldFilters: CustomFieldFilter[] = [];
    if (parsedFf.length > 0) {
      const defs = await prisma.fieldDefinition.findMany({
        where: { id: { in: parsedFf.map((f) => f.fieldId) } },
        select: { id: true, type: true },
      });
      const typeById = new Map(defs.map((d) => [d.id, d.type]));
      customFieldFilters = parsedFf
        .map((token) => {
          const type = typeById.get(token.fieldId);
          if (!type || !isSearchFilterableFieldType(type)) return null;
          return { fieldId: token.fieldId, type, values: token.values };
        })
        .filter((f): f is CustomFieldFilter => Boolean(f));
    }

    const instanceSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { defaultTimezone: true },
    });
    const instanceTimezone = instanceSettings?.defaultTimezone || 'UTC';

    const cursor = decodeCursor(req.query.cursor);

    const { items, totalCount, nextCursor } = await runActivitySearchQuery({
      effectiveWorkspaceIds,
      q,
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
      statusCategories: statusCategoryQuery.values,
      duePreset,
      openOnly,
      priorityIds,
      labels,
      customFieldFilters,
      instanceTimezone,
      pageSize,
      sortBy,
      sortOrder,
      cursor,
    });

    const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(items));
    const enrichedItems = await withColumnFieldDisplays(
      await enrichActivityCardMetadata(enrichActivityListRows(items, avatarMap) as any),
    );

    return res.json({
      items: enrichedItems.map((activity: any) => ({
        ...activity,
        canonicalPath: activityDetailPath(activity.workspace.slug, activity.key),
        startDate: activity.startDate instanceof Date ? activity.startDate.toISOString() : activity.startDate ?? null,
        dueDate: activity.dueDate instanceof Date ? activity.dueDate.toISOString() : activity.dueDate ?? null,
        completedAt: activity.completedAt instanceof Date ? activity.completedAt.toISOString() : activity.completedAt ?? null,
      })),
      nextCursor,
      pageSize,
      totalCount,
    });
  } catch (error) {
    console.error('Search query error:', error);
    return res.status(500).json({ error: 'Failed to search activities' });
  }
});

// NG-605-P1: rebuild search excerpts for selected workspaces (SYSTEM_ADMIN only).
router.post('/reindex', authenticateToken, async (req, res) => {
  try {
    const globalRole = (req as any).user.globalRole as string | undefined;
    if (globalRole !== 'SYSTEM_ADMIN') {
      return res.status(403).json({ error: 'System admin required' });
    }

    const raw = req.body?.workspaceIds;
    if (!Array.isArray(raw) || raw.length === 0) {
      return res.status(400).json({ error: 'workspaceIds must be a non-empty array' });
    }

    const workspaceIds = raw.filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (workspaceIds.length === 0) {
      return res.status(400).json({ error: 'workspaceIds must contain valid workspace ids' });
    }

    const results = await reindexWorkspaces(workspaceIds);
    return res.json({ results });
  } catch (error) {
    console.error('Search reindex error:', error);
    return res.status(500).json({ error: 'Search reindex failed' });
  }
});

// NG-095 / NG-755: POST /api/search/export — `{ "ids": string[], "columns"?: string[] }`.
// GET /api/search/export removed (avoid unbounded exports + URL length limits).
router.post('/export', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const uniqueIds = normalizeExportIds(req.body);
    if (!uniqueIds) {
      return res.status(400).json({ error: 'Request body must include a non-empty "ids" array of activity UUIDs' });
    }
    const columns = normalizeExportColumns(req.body);

    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const allowed = new Set(discoverable);

    const rows = await prisma.activity.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        ...activityRowSelect,
        workspaceId: true,
      },
    });

    if (rows.length !== uniqueIds.length) {
      return res.status(400).json({ error: 'One or more activity ids were not found' });
    }

    for (const r of rows) {
      if (!allowed.has(r.workspaceId)) {
        return res.status(403).json({ error: 'One or more activities are not in an accessible workspace' });
      }
      try {
        await assertWorkspaceReadable(userId, globalRole, r.workspaceId);
      } catch {
        return res.status(403).json({ error: 'One or more activities are not accessible for export' });
      }
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = uniqueIds.map((id) => byId.get(id)).filter(Boolean) as typeof rows;
    const enriched = await withColumnFieldDisplays(ordered as any);

    const csv = activitiesToCsv(enriched as any, true, columns);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="search-export.csv"');
    return res.send(csv);
  } catch (error) {
    console.error('Search export error:', error);
    return res.status(500).json({ error: 'Failed to export search results' });
  }
});

export default router;

