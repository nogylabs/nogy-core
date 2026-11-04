import type { ActivityStatusCategory } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { buildActivitySearchWhere } from '../../search/shared/build-where.js';
import {
  isSearchFilterableFieldType,
  type CustomFieldFilter,
} from '../../search/shared/field-filters.js';
import { parseDuePreset, parseStatusCategories } from '../../search/shared/query-params.js';
import { VIEWER_USER_FILTER_TOKEN } from '../../search/shared/resolve-viewer-user-filter-ids.js';
import type { SavedFilterQueryV1 } from './saved-filter-query-v1.js';

function resolvePeopleIds(values: string[] | undefined, viewerUserId: string): string[] {
  return (values || []).map((id) => (id === VIEWER_USER_FILTER_TOKEN ? viewerUserId : id));
}

async function loadInstanceTimezone(): Promise<string> {
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  return row?.defaultTimezone || 'UTC';
}

async function resolveCustomFieldFilters(
  fieldFilters: Record<string, string[]> | undefined,
): Promise<CustomFieldFilter[]> {
  if (!fieldFilters || typeof fieldFilters !== 'object') return [];
  const entries = Object.entries(fieldFilters).filter(
    ([, values]) => Array.isArray(values) && values.length > 0,
  );
  if (entries.length === 0) return [];
  const defs = await prisma.fieldDefinition.findMany({
    where: { id: { in: entries.map(([id]) => id) } },
    select: { id: true, type: true },
  });
  const typeById = new Map(defs.map((d) => [d.id, d.type]));
  return entries
    .map(([fieldId, values]) => {
      const type = typeById.get(fieldId);
      if (!type || !isSearchFilterableFieldType(type)) return null;
      return { fieldId, type, values };
    })
    .filter((f): f is CustomFieldFilter => Boolean(f));
}

export async function buildWhereFromSavedFilterQuery(
  query: SavedFilterQueryV1,
  viewerUserId: string,
  globalRole?: string,
): Promise<any> {
  const discoverable = await listDiscoverableWorkspaceIds(viewerUserId, globalRole);
  const allowed = new Set(discoverable);
  const filterWorkspaceIds = Array.isArray(query.workspaceIds) ? query.workspaceIds : [];
  const effectiveWorkspaceIds =
    filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;

  if (effectiveWorkspaceIds.length === 0) {
    return { id: { in: [] } };
  }

  const instanceTimezone = await loadInstanceTimezone();
  const customFieldFilters = await resolveCustomFieldFilters(query.fieldFilters);

  return buildActivitySearchWhere({
    effectiveWorkspaceIds,
    q: typeof query.q === 'string' ? query.q.trim() : '',
    assigneeIds: resolvePeopleIds(query.assigneeIds, viewerUserId),
    reporterIds: resolvePeopleIds(query.reporterIds, viewerUserId),
    typeKeys: Array.isArray(query.typeKeys) ? query.typeKeys : [],
    statusKeys: Array.isArray(query.statusKeys) ? query.statusKeys : [],
    statusCategories: parseStatusCategories(
      Array.isArray(query.statusCategories) ? query.statusCategories.join(',') : '',
    ).values as ActivityStatusCategory[],
    duePreset: query.duePreset ? parseDuePreset(query.duePreset) : null,
    openOnly: query.openOnly === true,
    priorityIds: Array.isArray(query.priorityIds) ? query.priorityIds : [],
    labels: Array.isArray(query.labels) ? query.labels : [],
    customFieldFilters,
    instanceTimezone,
  });
}
