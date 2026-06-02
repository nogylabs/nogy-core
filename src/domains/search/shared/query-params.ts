import type { ActivityStatusCategory } from '@prisma/client';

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
  | 'relevance';
export type SortOrder = 'asc' | 'desc';
export type DuePreset = 'today' | 'overdue';

const STATUS_CATEGORIES = new Set<string>(['TODO', 'IN_PROGRESS', 'BLOCKED', 'WAITING', 'DONE']);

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
    by === 'reporter' ||
    by === 'dueDate' ||
    by === 'startDate' ||
    by === 'completedAt'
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

export function parseStatusCategories(raw: unknown): ActivityStatusCategory[] {
  return parseCsv(raw).filter((v): v is ActivityStatusCategory => STATUS_CATEGORIES.has(v)) as ActivityStatusCategory[];
}

export function parseDuePreset(raw: unknown): DuePreset | null {
  if (raw === 'today' || raw === 'overdue') return raw;
  return null;
}

export function parseOpenOnly(raw: unknown): boolean {
  return raw === 'true' || raw === true;
}

