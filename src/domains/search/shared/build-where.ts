import type { ActivityStatusCategory } from '@prisma/client';
import type { DuePreset, SortBy, SortOrder } from './query-params.js';
import { buildDuePresetWhere } from './due-date-presets.js';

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
    instanceTimezone = 'UTC',
    refDate = new Date(),
  } = args;

  const dueWhere = duePreset ? buildDuePresetWhere(duePreset, instanceTimezone, refDate) : {};

  const statusClauses: any[] = [];
  if (statusKeys.length > 0) statusClauses.push({ currentStatus: { key: { in: statusKeys } } });
  if (statusCategories.length > 0) statusClauses.push({ currentStatus: { category: { in: statusCategories } } });

  const base: any = {
    archivedAt: null,
    ...(effectiveWorkspaceIds && effectiveWorkspaceIds.length > 0 ? { workspaceId: { in: effectiveWorkspaceIds } } : {}),
    ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
    ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
    ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
    ...(openOnly ? { completedAt: null } : {}),
    ...dueWhere,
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

  if (statusClauses.length === 1) {
    return { ...base, ...statusClauses[0] };
  }
  if (statusClauses.length > 1) {
    return { ...base, AND: statusClauses };
  }
  return base;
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
    default:
      return [{ updatedAt: ord }, { id: ord }];
  }
}

