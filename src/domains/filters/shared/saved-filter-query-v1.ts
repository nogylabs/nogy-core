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
  /** NG-741 / NG-740 — PriorityOption ids */
  priorityIds?: string[];
  /** NG-741 / NG-740 — activity tags (pipe in URL) */
  labels?: string[];
  /** NG-741 — More fields visibility tokens (`labels`, `priority`, `f:<id>`) */
  moreFields?: string[];
  /** NG-741 / NG-740 — custom field filters map fieldId → option/user ids */
  fieldFilters?: Record<string, string[]>;
  /** NG-755 — Configure columns labels restored via `cols` URL param */
  visibleColumns?: string[];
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

function toPipe(values: string[] | undefined): string | undefined {
  const v = uniqSorted(values);
  return v.length ? v.join('|') : undefined;
}

function encodeFf(map: Record<string, string[]> | undefined): string | undefined {
  if (!map || typeof map !== 'object') return undefined;
  const parts = Object.entries(map)
    .filter(([, values]) => Array.isArray(values) && values.length > 0)
    .map(([fieldId, values]) => `${fieldId}:${uniqSorted(values).join('|')}`)
    .sort((a, b) => a.localeCompare(b));
  return parts.length ? parts.join(';') : undefined;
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
  const priorityIds = toCsv(query.priorityIds);
  const labels = toPipe(query.labels);
  const moreFields = toCsv(query.moreFields);
  const ff = encodeFf(query.fieldFilters);
  if (workspaceIds) params.set('workspaceIds', workspaceIds);
  if (typeKeys) params.set('typeKeys', typeKeys);
  if (statusKeys) params.set('statusKeys', statusKeys);
  if (statusCategories) params.set('statusCategories', statusCategories);
  if (assigneeIds) params.set('assigneeIds', assigneeIds);
  if (reporterIds) params.set('reporterIds', reporterIds);
  if (priorityIds) params.set('priorityIds', priorityIds);
  if (labels) params.set('labels', labels);
  if (moreFields) params.set('moreFields', moreFields);
  if (ff) params.set('ff', ff);
  if (query.duePreset === 'today' || query.duePreset === 'overdue') {
    params.set('duePreset', query.duePreset);
  }
  if (query.openOnly === true) params.set('openOnly', 'true');
  params.set('sort', `${sortField}:${sortDirection}`);
  params.set('pageSize', String(pageSize));
  const cols = Array.isArray(query.visibleColumns)
    ? query.visibleColumns.map((c) => String(c).trim()).filter(Boolean)
    : [];
  if (cols.length) params.set('cols', cols.join('|'));

  const qs = params.toString();
  return qs ? `/home/search?${qs}` : '/home/search';
}
