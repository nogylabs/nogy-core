export type SortBy = 'updatedAt' | 'key' | 'summary' | 'workspace' | 'type' | 'status' | 'assignee' | 'reporter';
export type SortOrder = 'asc' | 'desc';

export function parseCsv(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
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
    by === 'reporter'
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

