import type { ActivityStatusCategory } from '@prisma/client';
import type { DuePreset, SortBy, SortOrder } from './query-params.js';
import { buildDuePresetWhere } from './due-date-presets.js';
import {
  buildCustomFieldWhereClauses,
  buildLabelsOperatorWhere,
  buildLabelsWhereClause,
  type CustomFieldFilter,
  type LabelsFilterOperator,
} from './field-filters.js';

// MVP0 visibility model:
//
// Current behavior:
// - Search operates instance-wide for authenticated users.
//
// Future evolution (NG-044 / permissions):
// - Inject permission-aware visibility constraints here.
// - Visibility will later depend on:
//   - workspace roles
//   - activity-level permissions
//   - restricted workspace access
//   - inheritance/security schemes
//
// IMPORTANT:
// Do not inline permission rules across routes.
// Centralize future visibility predicates in one place (this module + Search domain policy).

export function buildActivitySearchWhere(args: {
  effectiveWorkspaceIds: string[] | null;
  q: string;
  assigneeIds: string[];
  reporterIds: string[];
  typeKeys: string[];
  statusKeys: string[];
  statusCategories?: ActivityStatusCategory[];
  duePreset?: DuePreset | null;
  openOnly?: boolean;
  priorityIds?: string[];
  labels?: string[];
  /** NGDEV-362 — default containsAny (UI). MCP may pass containsAll / containsNone. */
  labelsOperator?: LabelsFilterOperator;
  parentIds?: string[];
  updatedAfter?: Date | null;
  updatedBefore?: Date | null;
  customFieldFilters?: CustomFieldFilter[];
  instanceTimezone?: string;
  refDate?: Date;
}): any {
  const {
    effectiveWorkspaceIds,
    q,
    assigneeIds,
    reporterIds,
    typeKeys,
    statusKeys,
    statusCategories = [],
    duePreset = null,
    openOnly = false,
    priorityIds = [],
    labels = [],
    labelsOperator = 'containsAny',
    parentIds = [],
    updatedAfter = null,
    updatedBefore = null,
    customFieldFilters = [],
    instanceTimezone = 'UTC',
    refDate = new Date(),
  } = args;

  const dueWhere = duePreset ? buildDuePresetWhere(duePreset, instanceTimezone, refDate) : {};

  const statusClauses: any[] = [];
  if (statusKeys.length > 0) statusClauses.push({ currentStatus: { key: { in: statusKeys } } });
  if (statusCategories.length > 0) statusClauses.push({ currentStatus: { category: { in: statusCategories } } });

  const andExtra: any[] = [];
  if (statusClauses.length > 1) andExtra.push(...statusClauses);

  const labelsClause =
    labelsOperator === 'containsAny'
      ? buildLabelsWhereClause(labels)
      : buildLabelsOperatorWhere(labelsOperator, labels);
  if (labelsClause) andExtra.push(labelsClause);
  andExtra.push(...buildCustomFieldWhereClauses(customFieldFilters));

  const updatedAtRange: Record<string, Date> = {};
  if (updatedAfter) updatedAtRange.gte = updatedAfter;
  if (updatedBefore) updatedAtRange.lte = updatedBefore;

  const base: any = {
    archivedAt: null,
    ...(effectiveWorkspaceIds && effectiveWorkspaceIds.length > 0 ? { workspaceId: { in: effectiveWorkspaceIds } } : {}),
    ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
    ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
    ...(parentIds.length > 0 ? { parentId: { in: parentIds } } : {}),
    ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
    ...(priorityIds.length > 0 ? { priorityOptionId: { in: priorityIds } } : {}),
    ...(openOnly ? { completedAt: null } : {}),
    ...(Object.keys(updatedAtRange).length > 0 ? { updatedAt: updatedAtRange } : {}),
    ...dueWhere,
    ...(statusClauses.length === 1 ? statusClauses[0] : {}),
    ...(q
      ? {
          OR: [
            { key: { contains: q, mode: 'insensitive' } },
            { summary: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
            { descriptionSearchExcerpt: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  if (andExtra.length === 0) return base;
  return { ...base, AND: [...(base.AND || []), ...andExtra] };
}

export function buildActivitySearchOrderBy(sortBy: SortBy, sortOrder: SortOrder): any[] {
  const ord = sortOrder === 'desc' ? ('desc' as const) : ('asc' as const);
  switch (sortBy) {
    case 'updatedAt':
      return [{ updatedAt: ord }, { id: ord }];
    case 'key':
      return [{ key: ord }, { id: ord }];
    case 'summary':
      return [{ summary: ord }, { id: ord }];
    case 'workspace':
      return [{ workspace: { slug: ord } }, { id: ord }];
    case 'type':
      return [{ activityType: { name: ord } }, { id: ord }];
    case 'status':
      return [{ currentStatus: { name: ord } }, { id: ord }];
    case 'reporter':
      return [{ reporter: { email: ord } }, { id: ord }];
    case 'assignee':
      return [{ assignee: { email: ord } }, { id: ord }];
    case 'dueDate':
      return [{ dueDate: ord }, { id: ord }];
    case 'startDate':
      return [{ startDate: ord }, { id: ord }];
    case 'completedAt':
      return [{ completedAt: ord }, { id: ord }];
    case 'lastActivity':
      return [{ lastActivityAt: ord }, { id: ord }];
    case 'priority':
      // PriorityOption.weight: higher = more urgent (NG-744 / NGB-094).
      return [{ priorityOption: { weight: ord } }, { id: ord }];
    default:
      return [{ updatedAt: ord }, { id: ord }];
  }
}
