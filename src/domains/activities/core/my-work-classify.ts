/**
 * NG-757-P1 / NGF-098 — pure My Work column classification (unique membership).
 * Precedence: recentlyCompleted → needsAttention → waiting → activeWork → readyToStart
 */

export type MyWorkColumnKey =
  | 'needsAttention'
  | 'readyToStart'
  | 'activeWork'
  | 'waiting'
  | 'recentlyCompleted';

export const MY_WORK_COLUMN_KEYS: MyWorkColumnKey[] = [
  'needsAttention',
  'readyToStart',
  'activeWork',
  'waiting',
  'recentlyCompleted',
];

export type MyWorkColumnStatusPrefs = {
  statusKeys?: string[];
  statusCategory?: string[];
};

export type MyWorkColumnPrefs = Partial<Record<MyWorkColumnKey, MyWorkColumnStatusPrefs>>;

export const DEFAULT_MY_WORK_COLUMN_PREFS: Record<
  Exclude<MyWorkColumnKey, 'recentlyCompleted'>,
  MyWorkColumnStatusPrefs
> = {
  needsAttention: { statusKeys: ['BLOCKED', 'ON_HOLD'] },
  activeWork: { statusCategory: ['IN_PROGRESS'], statusKeys: ['IN_PROGRESS', 'REOPENED'] },
  readyToStart: { statusCategory: ['TODO'], statusKeys: ['TODO', 'OPEN'] },
  waiting: { statusKeys: ['WAITING', 'IN_REVIEW'] },
};

export type StatusCatalogEntry = {
  key: string;
  category: string;
};

export type MyWorkClassifyInput = {
  id: string;
  assigneeId: string | null;
  reporterId: string | null;
  statusKey: string;
  statusCategory: string;
  dueDate: Date | null;
  completedAt: Date | null;
  archivedAt: Date | null;
  priorityKey: string | null;
  priorityWeight: number | null;
};

export type ClassifyContext = {
  viewerUserId: string;
  prefs: MyWorkColumnPrefs;
  catalog: StatusCatalogEntry[];
  /** Start of "today" in instance TZ as UTC midnight for dueDate storage. */
  todayStartUtc: Date;
  /** completedAt must be >= this for Recently Completed (typically now - 7d). */
  completedSince: Date;
  now?: Date;
};

function normCat(c: string): string {
  return (c || '').trim().toUpperCase();
}

export function resolveEffectiveStatusKeys(
  prefs: MyWorkColumnStatusPrefs | undefined,
  catalog: StatusCatalogEntry[],
): string[] {
  const explicit = prefs?.statusKeys ?? [];
  const categories = (prefs?.statusCategory ?? []).map(normCat);
  const fromCategory =
    categories.length > 0
      ? catalog.filter((s) => categories.includes(normCat(s.category))).map((s) => s.key)
      : [];

  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const key of catalog.map((s) => s.key)) {
    if ((explicit.includes(key) || fromCategory.includes(key)) && !seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  for (const key of explicit) {
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  return ordered;
}

export function mergeColumnPrefs(incoming?: MyWorkColumnPrefs | null): MyWorkColumnPrefs {
  return {
    needsAttention: {
      ...DEFAULT_MY_WORK_COLUMN_PREFS.needsAttention,
      ...(incoming?.needsAttention || {}),
    },
    activeWork: {
      ...DEFAULT_MY_WORK_COLUMN_PREFS.activeWork,
      ...(incoming?.activeWork || {}),
    },
    readyToStart: {
      ...DEFAULT_MY_WORK_COLUMN_PREFS.readyToStart,
      ...(incoming?.readyToStart || {}),
    },
    waiting: {
      ...DEFAULT_MY_WORK_COLUMN_PREFS.waiting,
      ...(incoming?.waiting || {}),
    },
    recentlyCompleted: incoming?.recentlyCompleted || {},
  };
}

/** Waiting mappings must never include BLOCKED-category statuses. */
export function waitingMappedKeys(
  prefs: MyWorkColumnPrefs,
  catalog: StatusCatalogEntry[],
): string[] {
  const keys = resolveEffectiveStatusKeys(prefs.waiting, catalog);
  const blockedKeys = new Set(
    catalog.filter((s) => normCat(s.category) === 'BLOCKED').map((s) => s.key),
  );
  return keys.filter((k) => !blockedKeys.has(k));
}

function isUrgent(input: MyWorkClassifyInput): boolean {
  const key = (input.priorityKey || '').toUpperCase();
  if (key === 'URGENT' || key === 'CRITICAL') return true;
  if (typeof input.priorityWeight === 'number' && input.priorityWeight >= 40) return true;
  return false;
}

function isOverdue(input: MyWorkClassifyInput, todayStartUtc: Date): boolean {
  if (!input.dueDate) return false;
  if (normCat(input.statusCategory) === 'DONE') return false;
  return input.dueDate.getTime() < todayStartUtc.getTime();
}

function isCompleted(input: MyWorkClassifyInput): boolean {
  return normCat(input.statusCategory) === 'DONE' || input.completedAt != null;
}

export function qualifiesRecentlyCompleted(input: MyWorkClassifyInput, ctx: ClassifyContext): boolean {
  if (input.archivedAt) return false;
  if (!isCompleted(input)) return false;
  if (!input.completedAt) return false;
  if (input.completedAt.getTime() < ctx.completedSince.getTime()) return false;
  const me = ctx.viewerUserId;
  return input.assigneeId === me || input.reporterId === me;
}

export function qualifiesNeedsAttention(input: MyWorkClassifyInput, ctx: ClassifyContext): boolean {
  if (input.archivedAt) return false;
  if (isCompleted(input)) return false;
  if (input.assigneeId !== ctx.viewerUserId) return false;

  if (normCat(input.statusCategory) === 'BLOCKED') return true;
  if (isOverdue(input, ctx.todayStartUtc)) return true;
  if (isUrgent(input)) return true;

  const mapped = resolveEffectiveStatusKeys(ctx.prefs.needsAttention, ctx.catalog);
  return mapped.includes(input.statusKey);
}

export function qualifiesWaiting(input: MyWorkClassifyInput, ctx: ClassifyContext): boolean {
  if (input.archivedAt) return false;
  if (isCompleted(input)) return false;
  if (normCat(input.statusCategory) === 'BLOCKED') return false;
  if (qualifiesNeedsAttention(input, ctx)) return false;

  const me = ctx.viewerUserId;
  // (A) Delegated: reported by me, assigned to someone else
  const delegated =
    input.reporterId === me &&
    input.assigneeId != null &&
    input.assigneeId !== me;

  // (B) Assigned to me + mapped Waiting status (never blocked — already excluded)
  const waitingKeys = waitingMappedKeys(ctx.prefs, ctx.catalog);
  const mappedWaiting = input.assigneeId === me && waitingKeys.includes(input.statusKey);

  return delegated || mappedWaiting;
}

export function qualifiesActiveWork(input: MyWorkClassifyInput, ctx: ClassifyContext): boolean {
  if (input.archivedAt) return false;
  if (isCompleted(input)) return false;
  if (input.assigneeId !== ctx.viewerUserId) return false;
  if (qualifiesNeedsAttention(input, ctx)) return false;
  if (qualifiesWaiting(input, ctx)) return false;
  const mapped = resolveEffectiveStatusKeys(ctx.prefs.activeWork, ctx.catalog);
  return mapped.includes(input.statusKey);
}

export function qualifiesReadyToStart(input: MyWorkClassifyInput, ctx: ClassifyContext): boolean {
  if (input.archivedAt) return false;
  if (isCompleted(input)) return false;
  if (input.assigneeId !== ctx.viewerUserId) return false;
  if (qualifiesNeedsAttention(input, ctx)) return false;
  if (qualifiesWaiting(input, ctx)) return false;
  if (qualifiesActiveWork(input, ctx)) return false;
  const mapped = resolveEffectiveStatusKeys(ctx.prefs.readyToStart, ctx.catalog);
  return mapped.includes(input.statusKey);
}

/** Primary column for an activity, or null if unclassified. */
export function primaryMyWorkColumn(
  input: MyWorkClassifyInput,
  ctx: ClassifyContext,
): MyWorkColumnKey | null {
  if (qualifiesRecentlyCompleted(input, ctx)) return 'recentlyCompleted';
  if (qualifiesNeedsAttention(input, ctx)) return 'needsAttention';
  if (qualifiesWaiting(input, ctx)) return 'waiting';
  if (qualifiesActiveWork(input, ctx)) return 'activeWork';
  if (qualifiesReadyToStart(input, ctx)) return 'readyToStart';
  return null;
}

export function defaultPageSize(column: MyWorkColumnKey): number {
  return column === 'recentlyCompleted' ? 10 : 20;
}
