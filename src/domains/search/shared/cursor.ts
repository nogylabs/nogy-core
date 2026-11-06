import type { SortBy, SortOrder } from './query-params.js';

type CursorValue = { sortBy: SortBy; value: string; id: string };

export type { CursorValue };

export function decodeCursor(raw: unknown): CursorValue | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const json = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as CursorValue;
    if (!parsed?.sortBy || typeof parsed.value !== 'string' || !parsed?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function encodeCursor(value: CursorValue): string {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}

export function cursorWhere(sortBy: SortBy, sortOrder: SortOrder, cursor: CursorValue): any {
  if (sortBy !== cursor.sortBy) return null;

  const op = sortOrder === 'desc' ? 'lt' : 'gt';
  const v = cursor.value;

  const compound = (field: any) => ({
    OR: [{ ...field(op, v) }, { ...field('equals', v), id: { [op]: cursor.id } }],
  });

  switch (sortBy) {
    case 'updatedAt':
      return compound((cmp: string, value: string) => ({ updatedAt: { [cmp]: new Date(value) } }));
    case 'key':
      return compound((cmp: string, value: string) => ({ key: { [cmp]: value } }));
    case 'summary':
      return compound((cmp: string, value: string) => ({ summary: { [cmp]: value } }));
    case 'workspace':
      return compound((cmp: string, value: string) => ({ workspace: { slug: { [cmp]: value } } }));
    case 'type':
      return compound((cmp: string, value: string) => ({ activityType: { name: { [cmp]: value } } }));
    case 'status':
      return compound((cmp: string, value: string) => ({ currentStatus: { name: { [cmp]: value } } }));
    case 'reporter':
      return compound((cmp: string, value: string) => ({ reporter: { email: { [cmp]: value } } }));
    case 'assignee':
      // Assignee can be null; treat nulls as empty-string for cursor comparisons.
      return compound((cmp: string, value: string) => ({
        OR: [{ assignee: null, ...(cmp === 'lt' ? {} : {}) }, { assignee: { email: { [cmp]: value } } }],
      }));
    case 'dueDate':
      return compound((cmp: string, value: string) => ({ dueDate: { [cmp]: new Date(value) } }));
    case 'startDate':
      return compound((cmp: string, value: string) => ({ startDate: { [cmp]: new Date(value) } }));
    case 'completedAt':
      return compound((cmp: string, value: string) => ({ completedAt: { [cmp]: new Date(value) } }));
    case 'lastActivity':
      return compound((cmp: string, value: string) => ({ lastActivityAt: { [cmp]: new Date(value) } }));
    case 'priority': {
      const weight = Number(v);
      if (!Number.isFinite(weight)) return null;
      return compound((_cmp: string, value: string) => ({
        priorityOption: { weight: { [_cmp]: Number(value) } },
      }));
    }
    default:
      return null;
  }
}

