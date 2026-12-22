import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { buildActivitySearchOrderBy, buildActivitySearchWhere } from '../../search/shared/build-where.js';
import { cursorWhere, decodeCursor, encodeCursor } from '../../search/shared/cursor.js';
import { enrichActivityCardMetadata } from '../../search/shared/activity-card-metadata.js';
import { parseCsv, parseSort, parseStatusCategories } from '../../search/shared/query-params.js';
import {
  runWorkspaceActivityListSearch,
  orderRowsByIds,
  MIN_TEXT_QUERY_LEN,
  activityTextQWhereForWorkspace,
} from '../../search/services/activity-fts-engine.service.js';
import { resolveAssigneeReporterFiltersFromRequest } from '../../search/shared/resolve-viewer-user-filter-ids.js';
import { activitiesToCsv, normalizeExportIds } from '../../search/shared/export-csv.js';
import {
  collectReporterAssigneeIds,
  enrichActivityListRows,
  loadAvatarMetaByUserIds,
} from '../../identity/user-avatar-enrichment.service.js';
import { getActivityTypeUsageCount } from '../services/workspace-metadata.js';
import {
  applyListFiltersToRollupFlatRows,
  filterRollupRootRows,
  loadPortfolioRollupFlatRows,
} from '../services/workspace-portfolio-rollup.service.js';
import {
  buildRootsWhere,
  loadWorkspaceTreeHasChildrenSet,
} from '../services/workspace-activity-list-roots.service.js';
import { withColumnFieldDisplays } from '../../activities/services/column-field-displays.js';

/** NG-095 IMP-095-1: union of each root id + all descendant activity ids in workspace (DB). */
function collectSubtreeIds(
  rows: { id: string; parentId: string | null }[],
  roots: string[],
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.parentId) continue;
    const arr = childrenByParent.get(r.parentId) || [];
    arr.push(r.id);
    childrenByParent.set(r.parentId, arr);
  }
  const out = new Set<string>();
  const uniqRoots = [...new Set(roots)].filter(Boolean);
  for (const root of uniqRoots) {
    out.add(root);
    let frontier = [root];
    while (frontier.length) {
      const next: string[] = [];
      for (const pid of frontier) {
        for (const cid of childrenByParent.get(pid) || []) {
          if (!out.has(cid)) {
            out.add(cid);
            next.push(cid);
          }
        }
      }
      frontier = next;
    }
  }
  return [...out];
}

const router = Router();

/** NG-113: root page size caps (Activities list). Flat mode keeps a higher cap for Kanban (`limit=1000`). */
const ROOT_LIST_DEFAULT = 50;
const ROOT_LIST_MAX = 100;
const FLAT_LIST_MAX = 5000;

const ACTIVITY_LIST_SELECT = {
  workspace: { select: { slug: true } },
  id: true,
  key: true,
  summary: true,
  description: true,
  rank: true,
  createdAt: true,
  updatedAt: true,
  lastActivityAt: true,
  lastActivityType: true,
  startDate: true,
  dueDate: true,
  completedAt: true,
  tags: true,
  parentId: true,
  parent: { select: { id: true, key: true, summary: true } },
  activityType: {
    select: {
      id: true,
      key: true,
      name: true,
      icon: true,
      color: true,
    },
  },
  currentStatus: {
    select: {
      key: true,
      name: true,
      color: true,
      category: true,
    },
  },
  reporter: {
    select: {
      id: true,
      email: true,
      fullName: true,
    },
  },
  assignee: {
    select: {
      id: true,
      email: true,
      fullName: true,
    },
  },
  priorityOption: {
    select: { id: true, key: true, name: true, color: true },
  },
} as const;

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function loadTypeIdToLevel(workspaceId: string): Promise<Map<string, number>> {
  const typeIdToLevel = new Map<string, number>();
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (workspace?.activityTypeSchemeId) {
    const assignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: {
        schemeLevel: { schemeId: workspace.activityTypeSchemeId },
      },
      include: { schemeLevel: true },
    });
    assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));
  }
  return typeIdToLevel;
}

function mapRowsWithLevel(
  rows: any[],
  typeIdToLevel: Map<string, number>,
  treeHasChildrenFromCount?: (row: any) => boolean,
): any[] {
  return rows.map((a: any) => ({
    ...a,
    canonicalPath: activityDetailPath(a.workspace.slug, a.key),
    parentId: a.parentId ?? null,
    activityTypeLevel: typeIdToLevel.get(a.activityType?.id) ?? null,
    ...(treeHasChildrenFromCount ? { treeHasChildren: treeHasChildrenFromCount(a) } : {}),
  }));
}

/**
 * NG-113 / NG-779-P7: resolve list-root id for an activity in a workspace.
 * Walks same-workspace parents only; stops when parent is null or outside this workspace
 * (foreign parent → current row is a synthetic list root).
 */
async function resolveRootActivityId(workspaceId: string, activityId: string): Promise<string | null> {
  let cur = activityId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const row = await prisma.activity.findFirst({
      where: { id: cur, workspaceId },
      select: {
        id: true,
        parentId: true,
        parent: { select: { workspaceId: true } },
      },
    });
    if (!row) return null;
    if (!row.parentId) return row.id;
    // Parent missing or other workspace → current is a list root (same as buildRootsWhere)
    if (!row.parent || row.parent.workspaceId !== workspaceId) return row.id;
    cur = row.parentId;
  }
  return null;
}

// NG-113: GET offset for roots list so a highlighted activity's root appears on-page (hierarchy mode, no text `q`).
router.get('/:id/activities/highlight-offset', async (req: any, res) => {
  try {
    const { id } = req.params;
    const activityId = typeof req.query.activityId === 'string' ? req.query.activityId.trim() : '';
    const rawLimit = parseInt(String(req.query.limit ?? ROOT_LIST_DEFAULT), 10);
    const pageSize = Number.isFinite(rawLimit)
      ? Math.min(ROOT_LIST_MAX, Math.max(1, rawLimit))
      : ROOT_LIST_DEFAULT;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    if (!activityId) {
      return res.status(400).json({ error: 'activityId query parameter is required' });
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length > 0) {
      return res.json({ offset: 0, limit: pageSize, totalMode: 'flat' });
    }

    const { assigneeIds, reporterIds } = resolveAssigneeReporterFiltersFromRequest(req, req.user.userId);
    const typeKeys = parseCsv(req.query.typeKeys);
    const statusKeys = parseCsv(req.query.statusKeys);
    const statusCategoryQuery = parseStatusCategories(req.query.statusCategories);
    if (statusCategoryQuery.invalid.length > 0) {
      return res.status(400).json({ error: 'Invalid statusCategories' });
    }

    const filterWhere = buildActivitySearchWhere({
      effectiveWorkspaceIds: [id],
      q: '',
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
      statusCategories: statusCategoryQuery.values,
    });
    // NG-779-P7: identical root membership as listMode=roots (non-rollup)
    const rootsWhere = buildRootsWhere(id, filterWhere);

    const rootId = await resolveRootActivityId(id, activityId);
    if (!rootId) {
      return res.status(404).json({ error: 'Activity not found in workspace' });
    }

    const target = await prisma.activity.findFirst({
      where: { AND: [rootsWhere, { id: rootId }] },
      select: { id: true, createdAt: true },
    });
    if (!target) {
      return res.json({ offset: 0, limit: pageSize, totalMode: 'roots' });
    }

    const newerCount = await prisma.activity.count({
      where: {
        AND: [
          rootsWhere,
          {
            OR: [
              { createdAt: { gt: target.createdAt } },
              { AND: [{ createdAt: target.createdAt }, { id: { gt: target.id } }] },
            ],
          },
        ],
      },
    });

    const offset = Math.floor(newerCount / pageSize) * pageSize;
    return res.json({ offset, limit: pageSize, totalMode: 'roots' });
  } catch (error) {
    console.error('Highlight offset error:', error);
    return res.status(500).json({ error: 'Failed to resolve highlight page' });
  }
});

// NG-113: lazy-load direct children for expand (workspace-scoped).
// NG-606: scope=portfolioRollup returns federated children (incl. cross-workspace bridge).
router.get('/:id/activities/:activityId/children', async (req: any, res) => {
  try {
    const { id, activityId } = req.params;
    const scopeRaw = typeof req.query.scope === 'string' ? req.query.scope.trim() : '';

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    if (scopeRaw === 'portfolioRollup') {
      const gate = await prisma.workspace.findUnique({
        where: { id },
        select: { type: true },
      });
      if (gate?.type !== 'PORTFOLIO') {
        return res.status(400).json({ error: 'scope=portfolioRollup requires a Portfolio workspace' });
      }
      const userId = req.user.userId as string;
      const globalRole = req.user.globalRole as string | undefined;
      const { rows: flatRows } = await loadPortfolioRollupFlatRows(id, userId, globalRole);
      const federatedIds = new Set(flatRows.map((r) => r.id));
      if (!federatedIds.has(activityId)) {
        return res.status(404).json({ error: 'Activity not found in portfolio rollup' });
      }
      const childFlat = flatRows.filter((r) => r.parentId === activityId);
      if (childFlat.length === 0) {
        return res.json({ items: [] });
      }
      const order = new Map(childFlat.map((r, i) => [r.id, i]));
      const ids = childFlat.map((r) => r.id);
      const rows = await prisma.activity.findMany({
        where: { id: { in: ids } },
        select: {
          ...ACTIVITY_LIST_SELECT,
          workspaceId: true,
        },
      });
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      const schemeLevelByWs = new Map<string, Map<string, number>>();
      for (const wsId of new Set(rows.map((r) => r.workspaceId))) {
        schemeLevelByWs.set(wsId, await loadTypeIdToLevel(wsId));
      }
      const hasChildInRollup = (childId: string) => flatRows.some((r) => r.parentId === childId);
      const withLevel = rows.map((a) => ({
        ...a,
        parentId: a.parentId && federatedIds.has(a.parentId) ? a.parentId : null,
        canonicalPath: activityDetailPath(a.workspace.slug, a.key),
        activityTypeLevel: schemeLevelByWs.get(a.workspaceId)?.get(a.activityType.id) ?? null,
        treeHasChildren: hasChildInRollup(a.id),
        rollupSourceWorkspaceId: a.workspaceId,
      }));
      const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(withLevel));
      const enriched = await withColumnFieldDisplays(enrichActivityListRows(withLevel, avatarMap));
      return res.json({ items: enriched });
    }

    const parent = await prisma.activity.findFirst({
      where: { id: activityId, workspaceId: id, archivedAt: null },
      select: { id: true },
    });
    if (!parent) {
      return res.status(404).json({ error: 'Parent activity not found in this workspace' });
    }

    const typeIdToLevel = await loadTypeIdToLevel(id);

    const rows = await prisma.activity.findMany({
      where: { workspaceId: id, parentId: activityId, archivedAt: null },
      select: {
        ...ACTIVITY_LIST_SELECT,
      },
      orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });

    // NG-779-P7-perf-opt: page/WS-scoped presence — no global _count.children
    const hasChildren = await loadWorkspaceTreeHasChildrenSet(
      id,
      rows.map((r) => r.id),
    );
    const items = mapRowsWithLevel(rows, typeIdToLevel, (row) => hasChildren.has(row.id));

    const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(items));
    const enriched = await withColumnFieldDisplays(
      await enrichActivityCardMetadata(enrichActivityListRows(items, avatarMap)),
    );

    return res.json({ items: enriched });
  } catch (error) {
    console.error('Get activity children error:', error);
    return res.status(500).json({ error: 'Failed to fetch child activities' });
  }
});

// Get activities for a workspace (paginated) — NG-044 read gate · NG-113 roots vs flat listMode
router.get('/:id/activities', async (req: any, res) => {
  try {
    const { id } = req.params;
    const listModeRaw = typeof req.query.listMode === 'string' ? req.query.listMode.trim().toLowerCase() : 'flat';
    const listMode = listModeRaw === 'roots' ? 'roots' : 'flat';

    const rawLimit = parseInt(String(req.query.limit ?? ''), 10);
    const rawOffset = parseInt(String(req.query.offset ?? '0'), 10);
    const skip = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;

    let take: number;
    if (listMode === 'roots') {
      take = Number.isFinite(rawLimit) ? Math.min(ROOT_LIST_MAX, Math.max(1, rawLimit)) : ROOT_LIST_DEFAULT;
    } else {
      const def = 20;
      take = Number.isFinite(rawLimit) ? Math.min(FLAT_LIST_MAX, Math.max(1, rawLimit)) : def;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const { assigneeIds, reporterIds } = resolveAssigneeReporterFiltersFromRequest(req, req.user.userId);
    const typeKeys = parseCsv(req.query.typeKeys);
    const statusKeys = parseCsv(req.query.statusKeys);
    const statusCategoryQuery = parseStatusCategories(req.query.statusCategories);
    if (statusCategoryQuery.invalid.length > 0) {
      return res.status(400).json({ error: 'Invalid statusCategories' });
    }

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const scopeRaw = typeof req.query.scope === 'string' ? req.query.scope.trim() : '';
    const sortRaw = typeof req.query.sort === 'string' ? req.query.sort : '';
    if (sortRaw.startsWith('lastActivity') && scopeRaw !== 'portfolioRollup') {
      const { sortBy, sortOrder } = parseSort(sortRaw);
      const cursor = decodeCursor(req.query.cursor);
      const whereBase = buildActivitySearchWhere({
        effectiveWorkspaceIds: [id],
        q,
        assigneeIds,
        reporterIds,
        typeKeys,
        statusKeys,
        statusCategories: statusCategoryQuery.values,
      });
      const where: any = { ...whereBase };
      const cursorClause = cursor ? cursorWhere(sortBy, sortOrder, cursor) : null;
      if (cursorClause) where.AND = [...(where.AND || []), cursorClause];
      const orderBy = buildActivitySearchOrderBy(sortBy, sortOrder);
      const [rows, totalCount] = await Promise.all([
        prisma.activity.findMany({
          where,
          select: ACTIVITY_LIST_SELECT,
          orderBy,
          take: take + 1,
        }),
        prisma.activity.count({ where: whereBase }),
      ]);
      const hasMore = rows.length > take;
      const page = hasMore ? rows.slice(0, take) : rows;
      const last = page[page.length - 1] as { id: string; lastActivityAt?: Date } | undefined;
      const nextCursor =
        hasMore && last?.lastActivityAt
          ? encodeCursor({ sortBy: 'lastActivity', value: last.lastActivityAt.toISOString(), id: last.id })
          : null;
      const typeIdToLevel = await loadTypeIdToLevel(id);
      const activitiesWithLevel = mapRowsWithLevel(page, typeIdToLevel);
      const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(activitiesWithLevel));
      const enriched = await withColumnFieldDisplays(
        await enrichActivityCardMetadata(enrichActivityListRows(activitiesWithLevel, avatarMap)),
      );
      return res.json({
        items: enriched,
        activities: enriched,
        total: totalCount,
        totalMode: 'flat',
        limit: take,
        nextCursor,
      });
    }
    if (scopeRaw === 'portfolioRollup') {
      const gate = await prisma.workspace.findUnique({
        where: { id },
        select: { type: true },
      });
      if (gate?.type !== 'PORTFOLIO') {
        return res.status(400).json({ error: 'scope=portfolioRollup requires a Portfolio workspace' });
      }
      const userId = req.user.userId as string;
      const globalRole = req.user.globalRole as string | undefined;
      const { rows: loadedRows, bridgeLevels } = await loadPortfolioRollupFlatRows(id, userId, globalRole);
      // NG-779-P7 / NGB-117: rollup must honor the same list filters as child workspaces.
      const flatRows = await applyListFiltersToRollupFlatRows(loadedRows, {
        q,
        assigneeIds,
        reporterIds,
        typeKeys,
        statusKeys,
        statusCategories: statusCategoryQuery.values,
      });
      const federatedIds = new Set(flatRows.map((r) => r.id));
      const hasChildInRollupTree = (childActivityId: string) =>
        flatRows.some((r) => r.parentId === childActivityId);

      if (listMode === 'roots') {
        const roots = filterRollupRootRows(flatRows);
        const total = roots.length;
        const page = roots.slice(skip, skip + take);
        const ids = page.map((r) => r.id);
        const rows =
          ids.length > 0
            ? await prisma.activity.findMany({
                where: { id: { in: ids } },
                select: { ...ACTIVITY_LIST_SELECT, workspaceId: true },
              })
            : [];
        const order = new Map(ids.map((aid, i) => [aid, i]));
        rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

        const schemeLevelByWs = new Map<string, Map<string, number>>();
        for (const wsId of new Set(rows.map((r) => r.workspaceId))) {
          schemeLevelByWs.set(wsId, await loadTypeIdToLevel(wsId));
        }
        const withLevel = rows.map((a) => ({
          ...a,
          canonicalPath: activityDetailPath(a.workspace.slug, a.key),
          parentId: a.parentId && federatedIds.has(a.parentId) ? a.parentId : null,
          activityTypeLevel: schemeLevelByWs.get(a.workspaceId)?.get(a.activityType.id) ?? null,
          treeHasChildren: hasChildInRollupTree(a.id),
          rollupSourceWorkspaceId: a.workspaceId,
        }));
        const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(withLevel));
        const enriched = await withColumnFieldDisplays(enrichActivityListRows(withLevel, avatarMap));
        return res.json({
          items: enriched,
          activities: enriched,
          total,
          totalMode: 'roots',
          limit: take,
          offset: skip,
          scope: 'portfolioRollup',
          rollupBridge: bridgeLevels,
        });
      }

      const flatPage = flatRows.slice(skip, skip + take);
      const ids = flatPage.map((r) => r.id);
      const rows =
        ids.length > 0
          ? await prisma.activity.findMany({
              where: { id: { in: ids } },
              select: { ...ACTIVITY_LIST_SELECT, workspaceId: true },
            })
          : [];
      const order = new Map(ids.map((aid, i) => [aid, i]));
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      const schemeLevelByWs = new Map<string, Map<string, number>>();
      for (const wsId of new Set(rows.map((r) => r.workspaceId))) {
        schemeLevelByWs.set(wsId, await loadTypeIdToLevel(wsId));
      }
      const withLevel = rows.map((a) => ({
        ...a,
        canonicalPath: activityDetailPath(a.workspace.slug, a.key),
        parentId: a.parentId && federatedIds.has(a.parentId) ? a.parentId : null,
        activityTypeLevel: schemeLevelByWs.get(a.workspaceId)?.get(a.activityType.id) ?? null,
        rollupSourceWorkspaceId: a.workspaceId,
      }));
      const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(withLevel));
      const enriched = await withColumnFieldDisplays(enrichActivityListRows(withLevel, avatarMap));
      return res.json({
        items: enriched,
        activities: enriched,
        total: flatRows.length,
        totalMode: 'flat',
        limit: take,
        offset: skip,
        scope: 'portfolioRollup',
        rollupBridge: bridgeLevels,
      });
    }

    const typeIdToLevel = await loadTypeIdToLevel(id);

    // NG-605-P2: text search (q ≥ 2) always uses Activity FTS Engine + flat list (Q605.P2.10 C).
    if (q.length >= MIN_TEXT_QUERY_LEN) {
      const ftsResult = await runWorkspaceActivityListSearch({
        workspaceId: id,
        q,
        assigneeIds,
        reporterIds,
        typeKeys,
        statusKeys,
        skip,
        take,
      });

      if (ftsResult) {
        const { ids, totalCount } = ftsResult;
        const rows =
          ids.length > 0
            ? await prisma.activity.findMany({
                where: { id: { in: ids } },
                select: { ...ACTIVITY_LIST_SELECT },
              })
            : [];

        const ordered = orderRowsByIds(rows, ids);
        const activitiesWithLevel = mapRowsWithLevel(ordered, typeIdToLevel);
        const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(activitiesWithLevel));
        const enriched = await withColumnFieldDisplays(enrichActivityListRows(activitiesWithLevel, avatarMap));

        return res.json({
          items: enriched,
          activities: enriched,
          total: totalCount,
          totalMode: 'flat',
          limit: take,
          offset: skip,
        });
      }
    }

    const filterWhere = buildActivitySearchWhere({
      effectiveWorkspaceIds: [id],
      q,
      assigneeIds,
      reporterIds,
      typeKeys,
      statusKeys,
      statusCategories: statusCategoryQuery.values,
    });

    if (listMode === 'roots') {
      // NG-779-P7 Part B: parentId null OR parent in another workspace (not absolute orphans only)
      const rootWhere = buildRootsWhere(id, filterWhere);

      const [rows, total] = await Promise.all([
        prisma.activity.findMany({
          where: rootWhere,
          select: {
            ...ACTIVITY_LIST_SELECT,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
          skip,
        }),
        prisma.activity.count({ where: rootWhere }),
      ]);

      // NG-779-P7-perf-opt Phase 1: page-bounded + workspace-scoped treeHasChildren
      // (replaces Prisma _count.children which aggregated across the whole Activity table)
      const hasChildren = await loadWorkspaceTreeHasChildrenSet(
        id,
        rows.map((r) => r.id),
      );
      const mapped = mapRowsWithLevel(rows, typeIdToLevel, (row) => hasChildren.has(row.id));

      const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(mapped));
      const enriched = await withColumnFieldDisplays(
        await enrichActivityCardMetadata(enrichActivityListRows(mapped, avatarMap)),
      );

      return res.json({
        items: enriched,
        activities: enriched,
        total,
        totalMode: 'roots',
        limit: take,
        offset: skip,
      });
    }

    const activities = await prisma.activity.findMany({
      where: filterWhere,
      select: { ...ACTIVITY_LIST_SELECT },
      orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
      take,
      skip,
    });

    const activitiesWithLevel = mapRowsWithLevel(activities, typeIdToLevel);

    const total = await prisma.activity.count({
      where: filterWhere,
    });

    const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(activitiesWithLevel));
    const enriched = await withColumnFieldDisplays(
      await enrichActivityCardMetadata(enrichActivityListRows(activitiesWithLevel, avatarMap)),
    );

    res.json({
      items: enriched,
      activities: enriched,
      total,
      totalMode: 'flat',
      limit: take,
      offset: skip,
    });
  } catch (error) {
    console.error('Get activities error:', error);
    res.status(500).json({ error: 'Failed to fetch activities' });
  }
});

// Get available activity types for workspace
router.get('/:id/activity-type-options', async (req: any, res) => {
  try {
    const { id } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const levelParam = req.query.level;
    const levelFilter =
      levelParam !== undefined && levelParam !== '' && !Number.isNaN(Number(levelParam))
        ? Number(levelParam)
        : null;

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        metadata: true,
        activityTypeSchemeId: true,
        activityTypeScheme: {
          include: {
            levels: {
              include: {
                assignments: {
                  include: {
                    type: {
                      select: {
                        id: true,
                        key: true,
                        name: true,
                        icon: true,
                        color: true,
                        description: true,
                      },
                    },
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
              orderBy: { level: 'asc' },
            },
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    if (!workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace does not have an Activity Type Scheme configured' });
    }

    type ActivityTypeOptionRow = {
      id: string;
      key: string;
      name: string;
      icon: string | null;
      color: string | null;
      description: string | null;
      level: number;
      usageCount: number;
      orderIndex: number;
    };

    const rows: ActivityTypeOptionRow[] = [];
    for (const schemeLevel of workspace.activityTypeScheme?.levels ?? []) {
      if (levelFilter != null && schemeLevel.level !== levelFilter) continue;
      for (const assignment of schemeLevel.assignments) {
        const t = assignment.type;
        rows.push({
          id: t.id,
          key: t.key,
          name: t.name,
          icon: t.icon,
          color: t.color,
          description: t.description,
          level: schemeLevel.level,
          usageCount: getActivityTypeUsageCount(workspace.metadata, t.key),
          orderIndex: assignment.orderIndex,
        });
      }
    }

    rows.sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    res.json(rows);
  } catch (error) {
    console.error('Get activity type options error:', error);
    res.status(500).json({ error: 'Failed to fetch activity type options' });
  }
});

// Get screen fields for a specific activity type in workspace
router.get('/:id/screens/for-type/:activityTypeId', async (req: any, res) => {
  try {
    const { id, activityTypeId } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        screenSchemeId: true,
        screenScheme: {
          include: {
            assignments: {
              where: {
                activityTypeId,
              },
              include: {
                screen: {
                  include: {
                    fields: {
                      include: {
                        field: {
                          include: {
                            options: {
                              orderBy: { orderIndex: 'asc' },
                            },
                          },
                        },
                      },
                      orderBy: { orderIndex: 'asc' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    if (!workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace does not have a Screen Scheme configured' });
    }

    const assignment = workspace.screenScheme?.assignments[0];
    if (!assignment) {
      return res.status(404).json({ error: 'No screen configured for this activity type' });
    }

    res.json({
      screenId: assignment.screen.id,
      screenName: assignment.screen.name,
      fields: assignment.screen.fields,
    });
  } catch (error) {
    console.error('Get screen for type error:', error);
    res.status(500).json({ error: 'Failed to fetch screen fields' });
  }
});

// GET /api/workspaces/:id/parent-candidates - parent candidates for Create Activity (workspace + child type known)
router.get('/:id/parent-candidates', async (req: any, res) => {
  try {
    const { id: workspaceId } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }
    const childTypeId = typeof req.query.childTypeId === 'string' ? req.query.childTypeId : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const actorId = (req as any).user.userId as string;

    if (!childTypeId) {
      return res.status(400).json({ error: 'childTypeId is required' });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { activityTypeSchemeId: true, type: true, parentId: true },
    });
    if (!workspace?.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
    }

    const assignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: { schemeLevel: { schemeId: workspace.activityTypeSchemeId } },
      include: { schemeLevel: true },
    });
    const typeIdToLevel = new Map<string, number>();
    assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));
    const childLevel = typeIdToLevel.get(childTypeId);
    if (childLevel == null) {
      return res.status(400).json({ error: 'Unable to resolve activity type level for this workspace scheme' });
    }

    const { loadSchemeLevelProfile, resolvePortfolioBridgeLevels } = await import(
      '../../activities/services/cross-workspace-parent.validation.js'
    );
    const childProfile = await loadSchemeLevelProfile(workspace.activityTypeSchemeId);

    const parentLevel = childLevel + 1;
    const allowedParentTypeIds = assignments
      .filter((a) => a.schemeLevel.level === parentLevel)
      .map((a) => a.typeId);

    const take = Number.isFinite(limit) ? Math.max(1, Math.min(20, limit)) : 8;

    const activitySelect = {
      id: true,
      key: true,
      summary: true,
      updatedAt: true,
      workspaceId: true,
      activityType: { select: { key: true, name: true, icon: true, color: true } },
    } as const;

    if (allowedParentTypeIds.length === 0 && childProfile && childLevel === childProfile.maxLevel) {
      const bridge = await resolvePortfolioBridgeLevels(workspaceId);
      if (bridge) {
        const portfolioWs = await prisma.workspace.findUnique({
          where: { id: bridge.portfolioId },
          select: { activityTypeSchemeId: true },
        });
        const portfolioProfile = await loadSchemeLevelProfile(portfolioWs?.activityTypeSchemeId ?? null);
        if (portfolioProfile) {
          const portfolioTypeRows = await prisma.activityTypeSchemeAssignment.findMany({
            where: {
              schemeLevel: { schemeId: portfolioProfile.schemeId, level: portfolioProfile.minLevel },
            },
            select: { typeId: true },
          });
          const crossTypeIds = portfolioTypeRows.map((t) => t.typeId);
          if (crossTypeIds.length) {
            const crossText = await activityTextQWhereForWorkspace(bridge.portfolioId, q);
            const crossItems = await prisma.activity.findMany({
              where: {
                workspaceId: bridge.portfolioId,
                activityTypeId: { in: crossTypeIds },
                ...(crossText || {}),
              },
              select: activitySelect,
              orderBy: { updatedAt: 'desc' },
              take,
            });
            return res.json({
              items: crossItems.map((r) => ({
                id: r.id,
                key: r.key,
                summary: r.summary,
                updatedAt: r.updatedAt,
                activityType: r.activityType,
                crossWorkspaceParent: true,
              })),
              rollupBridge: bridge,
            });
          }
        }
      }
      return res.json({ items: [] });
    }

    if (allowedParentTypeIds.length === 0) return res.json({ items: [] });

    const textFilter = await activityTextQWhereForWorkspace(workspaceId, q);
    const baseWhere: any = {
      workspaceId,
      activityTypeId: { in: allowedParentTypeIds },
      archivedAt: null,
      ...(textFilter || {}),
    };

    const relevant = await prisma.activity.findMany({
      where: {
        ...baseWhere,
        OR: [{ creatorId: actorId }, { assigneeId: actorId }],
      },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take,
    });

    const filler =
      relevant.length < take
        ? await prisma.activity.findMany({
            where: { ...baseWhere, id: { notIn: relevant.map((r) => r.id) } },
            select: {
              id: true,
              key: true,
              summary: true,
              updatedAt: true,
              activityType: { select: { key: true, name: true, icon: true, color: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: take - relevant.length,
          })
        : [];

    return res.json({ items: [...relevant, ...filler] });
  } catch (error) {
    console.error('Get workspace parent candidates error:', error);
    return res.status(500).json({ error: 'Failed to fetch parent candidates' });
  }
});

// Get workspace field scheme (for field customization)
router.get('/:id/field-scheme', async (req: any, res) => {
  try {
    const { id } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        screenScheme: {
          select: {
            fieldScheme: {
              include: {
                fields: {
                  include: {
                    field: {
                      select: {
                        id: true,
                        key: true,
                        name: true,
                        type: true,
                        isSystem: true,
                      },
                    },
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!workspace?.screenScheme?.fieldScheme) {
      return res.status(404).json({ error: 'Field scheme not found for this workspace' });
    }

    const fields = workspace.screenScheme.fieldScheme.fields.map((sf: any) => ({
      id: sf.field.id,
      key: sf.field.key,
      name: sf.field.name,
      type: sf.field.type,
      isSystem: sf.field.isSystem,
    }));

    res.json({ fields });
  } catch (error) {
    console.error('Get field scheme error:', error);
    res.status(500).json({ error: 'Failed to fetch field scheme' });
  }
});

// NG-095 IMP-095-1: POST /api/workspaces/:id/activities/subtree-ids — DB closure for selection (roots in body.ids).
router.post('/:id/activities/subtree-ids', async (req: any, res) => {
  try {
    const { id } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const raw = req.body?.ids;
    const roots = Array.isArray(raw) ? raw.filter((x: unknown) => typeof x === 'string') : [];
    const uniqueRoots = [...new Set(roots.map((s: string) => s.trim()).filter(Boolean))];
    if (uniqueRoots.length === 0) {
      return res.status(400).json({ error: 'Request body must include a non-empty "ids" array of activity UUIDs' });
    }

    const rows = await prisma.activity.findMany({
      where: { workspaceId: id },
      select: { id: true, parentId: true },
    });
    const allowed = new Set(rows.map((r) => r.id));
    const filteredRoots = uniqueRoots.filter((r) => allowed.has(r));
    if (filteredRoots.length === 0) {
      return res.status(400).json({ error: 'No valid activity ids for this workspace' });
    }

    const ids = collectSubtreeIds(rows, filteredRoots);
    return res.json({ ids });
  } catch (error) {
    console.error('Subtree ids error:', error);
    return res.status(500).json({ error: 'Failed to resolve subtree ids' });
  }
});

// NG-095: POST /api/workspaces/:id/activities/export — selection-only CSV.
router.post('/:id/activities/export', async (req: any, res) => {
  try {
    const { id } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const uniqueIds = normalizeExportIds(req.body);
    if (!uniqueIds) {
      return res.status(400).json({ error: 'Request body must include a non-empty "ids" array of activity UUIDs' });
    }

    const rows = await prisma.activity.findMany({
      where: { id: { in: uniqueIds }, workspaceId: id },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        activityType: { select: { name: true } },
        currentStatus: { select: { name: true } },
        reporter: { select: { email: true, fullName: true } },
        assignee: { select: { email: true, fullName: true } },
      },
    });

    if (rows.length !== uniqueIds.length) {
      return res.status(400).json({ error: 'One or more activity ids were not found in this workspace' });
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = uniqueIds.map((iid) => byId.get(iid)).filter(Boolean) as typeof rows;

    const csv = activitiesToCsv(
      ordered.map((r) => ({
        ...r,
        workspace: null,
      })),
      false,
    );

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="activities-${id}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Export activities error:', error);
    res.status(500).json({ error: 'Failed to export activities' });
  }
});

export default router;
