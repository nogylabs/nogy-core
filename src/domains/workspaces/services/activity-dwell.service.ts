import { ActivityEventType, type ActivityStatusCategory } from '@prisma/client';

export type StatusSnapshot = {
  id: string;
  key?: string | null;
  name?: string | null;
  category?: ActivityStatusCategory | string | null;
};

export function parseStatusSnapshot(value: unknown): StatusSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const o = value as Record<string, unknown>;
  const id = o.id;
  if (typeof id !== 'string' || !id) return null;
  return {
    id,
    key: typeof o.key === 'string' ? o.key : null,
    name: typeof o.name === 'string' ? o.name : null,
    category: (typeof o.category === 'string' ? o.category : null) as ActivityStatusCategory | string | null,
  };
}

export type StatusTimelineEvent = {
  createdAt: Date;
  type: ActivityEventType;
  toValue: unknown;
};

/** Last open segment: entered current status at last event time → now. */
export function currentStatusDwellMs(
  events: StatusTimelineEvent[],
  currentStatusId: string,
  now: Date
): { dwellMs: number | null; incompleteHistory: boolean } {
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (sorted.length === 0) {
    return { dwellMs: null, incompleteHistory: true };
  }
  const last = sorted[sorted.length - 1]!;
  const lastStatus = parseStatusSnapshot(last.toValue);
  if (!lastStatus || lastStatus.id !== currentStatusId) {
    return { dwellMs: null, incompleteHistory: true };
  }
  return { dwellMs: Math.max(0, now.getTime() - last.createdAt.getTime()), incompleteHistory: false };
}

export type CategoryInstant = { at: Date; category: string; statusKey: string | null };

/** Build ordered list of (timestamp, category) at each transition from CREATED + STATUS_CHANGED. */
export function statusCategoryTimeline(events: StatusTimelineEvent[]): CategoryInstant[] {
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const out: CategoryInstant[] = [];
  for (const e of sorted) {
    if (e.type !== ActivityEventType.CREATED && e.type !== ActivityEventType.STATUS_CHANGED) continue;
    const snap = parseStatusSnapshot(e.toValue);
    if (!snap?.category) continue;
    out.push({
      at: e.createdAt,
      category: String(snap.category),
      statusKey: snap.key ?? null,
    });
  }
  return out;
}

/**
 * MVP0 cycle time: first IN_PROGRESS category → first DONE category (exclude CANCELLED key as end).
 * Returns null if missing start/end or Q4.2 exclusion (never IN_PROGRESS before DONE end).
 */
export function cycleTimeMsFromTimeline(
  timeline: CategoryInstant[],
  now: Date
): { cycleMs: number | null; excludedNoInProgress: boolean } {
  let start: Date | null = null;
  let end: Date | null = null;
  for (const row of timeline) {
    if (row.category === 'IN_PROGRESS' && !start) {
      start = row.at;
    }
  }
  for (const row of timeline) {
    if (row.category === 'DONE' && row.statusKey !== 'CANCELLED') {
      end = row.at;
      break;
    }
  }
  if (!start || !end) return { cycleMs: null, excludedNoInProgress: !start };
  if (end.getTime() < start.getTime()) return { cycleMs: null, excludedNoInProgress: true };
  const cycleMs = end.getTime() - start.getTime();
  if (cycleMs < 0) return { cycleMs: null, excludedNoInProgress: true };
  return { cycleMs, excludedNoInProgress: false };
}

export function medianSorted(sortedAsc: number[]): number | null {
  if (sortedAsc.length === 0) return null;
  const mid = Math.floor(sortedAsc.length / 2);
  if (sortedAsc.length % 2 === 1) return sortedAsc[mid]!;
  return (sortedAsc[mid - 1]! + sortedAsc[mid]!) / 2;
}
