/**
 * NG-095 / NG-755: selection-only activity CSV export.
 * When `columns` is provided, headers/cells follow that list (displayed search columns).
 */
export type ActivityExportRow = {
  id: string;
  key: string;
  summary: string;
  description?: string | null;
  createdAt?: Date | string | null;
  updatedAt: Date | string;
  startDate?: Date | string | null;
  dueDate?: Date | string | null;
  completedAt?: Date | string | null;
  tags?: unknown;
  workspace?: { slug: string; name: string } | null;
  activityType: { name: string };
  currentStatus: { name: string };
  reporter: { email: string | null; fullName: string | null };
  assignee: { email: string | null; fullName: string | null } | null;
  priorityOption?: { name: string } | null;
  parent?: { key?: string | null; summary?: string | null } | null;
  columnValues?: Record<string, string>;
};

const DEFAULT_COLUMNS_WITH_WORKSPACE = [
  'Workspace',
  'Key',
  'Summary',
  'Type',
  'Status',
  'Reporter',
  'Assignee',
  'Updated',
];

const DEFAULT_COLUMNS_WITHOUT_WORKSPACE = [
  'Key',
  'Summary',
  'Type',
  'Status',
  'Reporter',
  'Assignee',
  'Updated',
];

function normalizeLabels(tags: unknown): string {
  if (Array.isArray(tags)) return tags.map(String).filter(Boolean).join(', ');
  if (typeof tags === 'string' && tags.trim()) return tags;
  return '';
}

function formatIso(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString();
}

function formatYmd(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().slice(0, 10);
}

export function cellForExportColumn(activity: ActivityExportRow, column: string): string {
  switch (column) {
    case 'Workspace':
      return activity.workspace ? `${activity.workspace.slug} — ${activity.workspace.name}` : '';
    case 'Key':
      return activity.key;
    case 'Summary':
      return activity.summary;
    case 'Type':
      return activity.activityType.name;
    case 'Status':
      return activity.currentStatus.name;
    case 'Reporter':
      return activity.reporter.fullName || activity.reporter.email || '';
    case 'Assignee':
      return activity.assignee ? activity.assignee.fullName || activity.assignee.email || '' : 'Unassigned';
    case 'Updated':
    case 'Last activity':
      return formatIso(activity.updatedAt);
    case 'Created':
      return formatIso(activity.createdAt);
    case 'Resolved':
    case 'Completed':
      return formatIso(activity.completedAt);
    case 'Due date':
      return formatYmd(activity.dueDate);
    case 'Start Date':
      return formatYmd(activity.startDate);
    case 'Priority':
      return activity.priorityOption?.name || '';
    case 'Labels':
      return normalizeLabels(activity.tags);
    case 'Description':
      return (activity.description || '').replace(/\s+/g, ' ').trim();
    case 'Parent':
      if (!activity.parent?.key) return '';
      return activity.parent.summary
        ? `${activity.parent.key} — ${activity.parent.summary}`
        : activity.parent.key;
    default:
      return (activity.columnValues?.[column] || '').replace(/\s+/g, ' ').trim();
  }
}

export function activitiesToCsv(
  activities: ActivityExportRow[],
  includeWorkspace: boolean,
  columns?: string[] | null,
): string {
  const headers =
    columns && columns.length > 0
      ? columns.includes('Workspace') || !includeWorkspace
        ? columns
        : ['Workspace', ...columns]
      : includeWorkspace
        ? DEFAULT_COLUMNS_WITH_WORKSPACE
        : DEFAULT_COLUMNS_WITHOUT_WORKSPACE;

  const rows = activities.map((a) => headers.map((col) => cellForExportColumn(a, col)));
  return [
    headers.join(','),
    ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
  ].join('\n');
}

export function normalizeExportIds(body: unknown): string[] | null {
  if (!body || typeof body !== 'object') return null;
  const ids = (body as { ids?: unknown }).ids;
  if (!Array.isArray(ids)) return null;
  const out = [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))];
  return out.length ? out : null;
}

export function normalizeExportColumns(body: unknown): string[] | null {
  if (!body || typeof body !== 'object') return null;
  const columns = (body as { columns?: unknown }).columns;
  if (!Array.isArray(columns)) return null;
  const out = columns.map((x) => String(x).trim()).filter(Boolean);
  return out.length ? out : null;
}
