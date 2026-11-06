export type SortBy =
  | 'updatedAt'
  | 'key'
  | 'summary'
  | 'workspace'
  | 'type'
  | 'status'
  | 'assignee'
  | 'reporter'
  | 'dueDate'
  | 'startDate'
  | 'completedAt'
  | 'lastActivity'
  | 'priority'
  | 'relevance';
export type SortOrder = 'asc' | 'desc';
export type DuePreset = 'today' | 'overdue';

export const ACTIVITY_STATUS_CATEGORIES = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'WAITING', 'DONE'] as const;
export type ActivityStatusCategoryName = (typeof ACTIVITY_STATUS_CATEGORIES)[number];

export function parseCsv(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Pipe-separated list (NG-740 labels — commas may appear in tag text). */
export function parsePipeList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseStatusCategories(raw: unknown): { values: ActivityStatusCategoryName[]; invalid: string[] } {
  const values: ActivityStatusCategoryName[] = [];
  const invalid: string[] = [];
  const seen = new Set<ActivityStatusCategoryName>();
  for (const token of parseCsv(raw)) {
    const key = token.toUpperCase();
    if (!(ACTIVITY_STATUS_CATEGORIES as readonly string[]).includes(key)) {
      invalid.push(token);
      continue;
    }
    const category = key as ActivityStatusCategoryName;
    if (!seen.has(category)) {
      seen.add(category);
      values.push(category);
    }
  }
  return { values, invalid };
}

export function parseSort(raw: unknown): { sortBy: SortBy; sortOrder: SortOrder } {
  if (typeof raw !== 'string' || !raw.trim()) return { sortBy: 'updatedAt', sortOrder: 'desc' };
  const [by, order] = raw.split(':').map((s) => s.trim());
  const sortBy: SortBy =
    by === 'updatedAt' ||
    by === 'key' ||
    by === 'summary' ||
    by === 'workspace' ||
    by === 'type' ||
    by === 'status' ||
    by === 'assignee' ||
    by === 'reporter' ||
    by === 'dueDate' ||
    by === 'startDate' ||
    by === 'completedAt' ||
    by === 'lastActivity' ||
    by === 'priority' ||
    by === 'relevance'
      ? (by as SortBy)
      : 'updatedAt';
  const sortOrder: SortOrder = order === 'asc' ? 'asc' : 'desc';
  return { sortBy, sortOrder };
}

export function clampPageSize(raw: unknown, defaultsTo = 50): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : defaultsTo;
  if (!Number.isFinite(n)) return defaultsTo;
  return Math.min(Math.max(Math.floor(n), 1), 200);
}

export function parseDuePreset(raw: unknown): DuePreset | null {
  if (raw === 'today' || raw === 'overdue') return raw;
  return null;
}

export function parseOpenOnly(raw: unknown): boolean {
  return raw === 'true' || raw === true;
}

