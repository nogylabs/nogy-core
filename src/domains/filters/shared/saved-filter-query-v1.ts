export type SavedFilterQueryV1 = {
  version: 1;
  q?: string;
  workspaceIds?: string[];
  typeKeys?: string[];
  statusKeys?: string[];
  statusCategories?: string[];
  assigneeIds?: string[];
  reporterIds?: string[];
  duePreset?: 'today' | 'overdue';
  openOnly?: boolean;
  sort?: { field?: string; direction?: string };
  pageSize?: number;
};

function uniqSorted(values: string[] | undefined): string[] {
  return Array.from(new Set((values || []).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function toCsv(values: string[] | undefined): string | undefined {
  const v = uniqSorted(values);
  return v.length ? v.join(',') : undefined;
}

export function canonicalUrlFromQueryJson(query: SavedFilterQueryV1): string {
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  const sortField = query.sort?.field || 'updatedAt';
  const sortDirection = query.sort?.direction === 'asc' ? 'asc' : 'desc';
  const pageSize = typeof query.pageSize === 'number' ? query.pageSize : 50;

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  const workspaceIds = toCsv(query.workspaceIds);
  const typeKeys = toCsv(query.typeKeys);
  const statusKeys = toCsv(query.statusKeys);
  const statusCategories = toCsv(query.statusCategories);
  const assigneeIds = toCsv(query.assigneeIds);
  const reporterIds = toCsv(query.reporterIds);
  if (workspaceIds) params.set('workspaceIds', workspaceIds);
  if (typeKeys) params.set('typeKeys', typeKeys);
  if (statusKeys) params.set('statusKeys', statusKeys);
  if (statusCategories) params.set('statusCategories', statusCategories);
  if (assigneeIds) params.set('assigneeIds', assigneeIds);
  if (reporterIds) params.set('reporterIds', reporterIds);
  if (query.duePreset === 'today' || query.duePreset === 'overdue') {
    params.set('duePreset', query.duePreset);
  }
  if (query.openOnly === true) params.set('openOnly', 'true');
  params.set('sort', `${sortField}:${sortDirection}`);
  params.set('pageSize', String(pageSize));

  const qs = params.toString();
  return qs ? `/home/search?${qs}` : '/home/search';
}
