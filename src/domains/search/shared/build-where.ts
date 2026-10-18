import type { ActivityStatusCategoryName, SortBy, SortOrder } from './query-params.js';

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
  statusCategories?: ActivityStatusCategoryName[];
}): any {
  const { effectiveWorkspaceIds, q, assigneeIds, reporterIds, typeKeys, statusKeys } = args;
  const statusCategories = args.statusCategories ?? [];
  const statusPredicate =
    statusKeys.length > 0 || statusCategories.length > 0
      ? {
          currentStatus: {
            ...(statusKeys.length > 0 ? { key: { in: statusKeys } } : {}),
            ...(statusCategories.length > 0 ? { category: { in: statusCategories } } : {}),
          },
        }
      : {};

  return {
    ...(effectiveWorkspaceIds && effectiveWorkspaceIds.length > 0 ? { workspaceId: { in: effectiveWorkspaceIds } } : {}),
    ...(assigneeIds.length > 0 ? { assigneeId: { in: assigneeIds } } : {}),
    ...(reporterIds.length > 0 ? { reporterId: { in: reporterIds } } : {}),
    ...(typeKeys.length > 0 ? { activityType: { key: { in: typeKeys } } } : {}),
    ...statusPredicate,
    ...(q
      ? {
          OR: [
            { key: { contains: q, mode: 'insensitive' } },
            { summary: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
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
    default:
      return [{ updatedAt: ord }, { id: ord }];
  }
}

