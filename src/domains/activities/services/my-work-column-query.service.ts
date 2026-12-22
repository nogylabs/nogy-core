import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import prisma from '../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { loadAvatarMetaByUserIds, nullableUserLite } from '../../identity/user-avatar-enrichment.service.js';
import {
  MY_WORK_COLUMN_KEYS,
  defaultPageSize,
  mergeColumnPrefs,
  primaryMyWorkColumn,
  type ClassifyContext,
  type MyWorkClassifyInput,
  type MyWorkColumnKey,
  type MyWorkColumnPrefs,
  type StatusCatalogEntry,
} from '../core/my-work-classify.js';

export type MyWorkColumnCard = {
  id: string;
  canonicalPath?: string;
  activityKey: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  statusKey: string;
  statusName: string;
  statusCategory: string;
  activityType: {
    key: string;
    name: string;
    icon: string | null;
    color: string | null;
  } | null;
  assignee: ReturnType<typeof nullableUserLite> | null;
  reporter: ReturnType<typeof nullableUserLite> | null;
  reporterId: string | null;
  priorityKey: string | null;
  priorityName: string | null;
  dueDateIso: string | null;
  updatedAtIso: string;
  completedAtIso: string | null;
  spentMinutes: number;
  /** Open WorkSession startedAt ISO, or null (NGDEV-403-P3). */
  activeSessionStartedAt?: string | null;
  columnKey: MyWorkColumnKey;
  waitingReason?: 'delegated' | 'workflow' | null;
};

export type MyWorkColumnPage = {
  columnKey: MyWorkColumnKey;
  items: MyWorkColumnCard[];
  nextCursor: string | null;
  hasMore: boolean;
  pageSize: number;
  /** Diagnostics for benchmarks (optional clients ignore). */
  meta?: { scanned: number; batches: number; ms: number };
};

type CursorPayload = { t: string; id: string };

const SCAN_BATCH = 200;
/** Safety valve only — never a silent correctness cap. Logs if hit. */
const MAX_SCAN_BATCHES = 100; // 20_000 rows scanned max per request

function encodeCursor(t: Date, id: string): string {
  const payload: CursorPayload = { t: t.toISOString(), id };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(raw: string | undefined | null): CursorPayload | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as CursorPayload;
    if (!parsed?.t || !parsed?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function ymdInTimezone(timeZone: string, date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function utcMidnightForYmd(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

async function loadInstanceTimezone(): Promise<string> {
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  return row?.defaultTimezone || 'UTC';
}

async function loadStatusCatalog(): Promise<StatusCatalogEntry[]> {
  const rows = await prisma.activityStatus.findMany({
    select: { key: true, category: true },
    orderBy: { key: 'asc' },
  });
  return rows.map((r) => ({ key: r.key, category: String(r.category) }));
}

async function loadMyWorkPrefs(userId: string): Promise<MyWorkColumnPrefs> {
  const pref = await prisma.userPreference.findUnique({
    where: { userId },
    select: { preferences: true },
  });
  const myWork = (pref?.preferences as any)?.myWork;
  const quadrants = myWork?.quadrants || myWork?.columns;
  if (!quadrants || typeof quadrants !== 'object') return mergeColumnPrefs();
  return mergeColumnPrefs(quadrants as MyWorkColumnPrefs);
}

function toClassifyInput(row: {
  id: string;
  assigneeId: string | null;
  reporterId: string | null;
  dueDate: Date | null;
  completedAt: Date | null;
  archivedAt: Date | null;
  currentStatus: { key: string; category: string };
  priorityOption: { key: string | null; weight: number | null } | null;
}): MyWorkClassifyInput {
  return {
    id: row.id,
    assigneeId: row.assigneeId,
    reporterId: row.reporterId,
    statusKey: row.currentStatus.key,
    statusCategory: String(row.currentStatus.category),
    dueDate: row.dueDate,
    completedAt: row.completedAt,
    archivedAt: row.archivedAt,
    priorityKey: row.priorityOption?.key ?? null,
    priorityWeight: row.priorityOption?.weight ?? null,
  };
}

function waitingReasonFor(
  input: MyWorkClassifyInput,
  viewerUserId: string,
): 'delegated' | 'workflow' | null {
  if (
    input.reporterId === viewerUserId &&
    input.assigneeId != null &&
    input.assigneeId !== viewerUserId
  ) {
    return 'delegated';
  }
  if (input.assigneeId === viewerUserId) return 'workflow';
  return null;
}

const rowSelect = {
  id: true,
  key: true,
  summary: true,
  workspaceId: true,
  assigneeId: true,
  reporterId: true,
  dueDate: true,
  completedAt: true,
  archivedAt: true,
  updatedAt: true,
  workspace: { select: { id: true, name: true, slug: true } },
  currentStatus: { select: { key: true, name: true, category: true } },
  activityType: { select: { key: true, name: true, icon: true, color: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
  priorityOption: { select: { key: true, name: true, weight: true } },
  spentDirectMinutes: true,
  spentChildrenMinutes: true,
  workSessions: {
    where: { endedAt: null },
    select: { startedAt: true },
    orderBy: { startedAt: 'desc' as const },
    take: 1,
  },
} as const;

type Row = {
  id: string;
  key: string;
  summary: string;
  workspaceId: string;
  assigneeId: string | null;
  reporterId: string | null;
  dueDate: Date | null;
  completedAt: Date | null;
  archivedAt: Date | null;
  updatedAt: Date;
  workspace: { id: string; name: string; slug: string };
  currentStatus: { key: string; name: string; category: string };
  activityType: { key: string; name: string; icon: string | null; color: string | null } | null;
  assignee: { id: string; email: string; fullName: string | null } | null;
  reporter: { id: string; email: string; fullName: string | null } | null;
  priorityOption: { key: string; name: string; weight: number } | null;
  spentDirectMinutes: number;
  spentChildrenMinutes: number;
  workSessions?: Array<{ startedAt: Date }>;
};

/**
 * Broad SQL prefilter (superset of column membership) to avoid scanning unrelated rows.
 * Exact unique membership still applied via primaryMyWorkColumn.
 */
function buildCandidateWhere(args: {
  columnKey: MyWorkColumnKey;
  userId: string;
  workspaceIds: string[];
  completedSince: Date;
}): Record<string, unknown> {
  const base = {
    workspaceId: { in: args.workspaceIds },
    archivedAt: null,
  };

  if (args.columnKey === 'recentlyCompleted') {
    return {
      ...base,
      completedAt: { gte: args.completedSince },
      OR: [{ assigneeId: args.userId }, { reporterId: args.userId }],
      currentStatus: { category: 'DONE' },
    };
  }

  if (args.columnKey === 'waiting') {
    // Superset: assigned-to-me OR delegated (reporter=me, assignee someone else)
    return {
      ...base,
      OR: [
        { assigneeId: args.userId },
        {
          AND: [
            { reporterId: args.userId },
            { assigneeId: { not: null } },
            { NOT: { assigneeId: args.userId } },
          ],
        },
      ],
      currentStatus: { category: { not: 'DONE' } },
    };
  }

  // Attention / active / ready: assigned to me, not done (attention may still be blocked)
  return {
    ...base,
    assigneeId: args.userId,
    currentStatus: { category: { not: 'DONE' } },
  };
}

function sortKey(columnKey: MyWorkColumnKey, row: Row, input: MyWorkClassifyInput): { t: Date; id: string } {
  if (columnKey === 'recentlyCompleted') {
    return { t: input.completedAt ?? row.updatedAt, id: row.id };
  }
  return { t: row.updatedAt, id: row.id };
}

function passesToolbarFilters(
  input: MyWorkClassifyInput,
  args: {
    duePreset?: 'today' | 'overdue' | null;
    blockedOnly?: boolean;
    priorityKeys?: string[];
    todayStartUtc: Date;
  },
): boolean {
  if (args.blockedOnly && String(input.statusCategory).toUpperCase() !== 'BLOCKED') return false;
  if (args.duePreset === 'overdue') {
    if (!input.dueDate || input.dueDate.getTime() >= args.todayStartUtc.getTime()) return false;
  }
  if (args.duePreset === 'today') {
    const end = new Date(args.todayStartUtc.getTime() + 24 * 60 * 60 * 1000);
    if (
      !input.dueDate ||
      input.dueDate.getTime() < args.todayStartUtc.getTime() ||
      input.dueDate.getTime() >= end.getTime()
    ) {
      return false;
    }
  }
  if (args.priorityKeys && args.priorityKeys.length > 0) {
    const set = new Set(args.priorityKeys.map((k) => k.toUpperCase()));
    if (!input.priorityKey || !set.has(input.priorityKey.toUpperCase())) return false;
  }
  return true;
}

/**
 * Fetch a page for one My Work column.
 * Streams candidate batches (no silent 900-cap). Classifies each row; collects until page filled.
 */
export async function queryMyWorkColumn(args: {
  userId: string;
  globalRole?: string;
  columnKey: string;
  cursor?: string | null;
  limit?: number;
  workspaceId?: string | null;
  duePreset?: 'today' | 'overdue' | null;
  blockedOnly?: boolean;
  priorityKeys?: string[];
}): Promise<MyWorkColumnPage> {
  const started = Date.now();
  const columnKey = args.columnKey as MyWorkColumnKey;
  if (!MY_WORK_COLUMN_KEYS.includes(columnKey)) {
    const err: any = new Error('Unknown My Work column');
    err.code = 'UNKNOWN_COLUMN';
    throw err;
  }

  const pageSize = Math.min(50, Math.max(1, args.limit ?? defaultPageSize(columnKey)));
  const [discoverable, tz, catalog, prefs] = await Promise.all([
    listDiscoverableWorkspaceIds(args.userId, args.globalRole),
    loadInstanceTimezone(),
    loadStatusCatalog(),
    loadMyWorkPrefs(args.userId),
  ]);

  let workspaceIds = discoverable;
  if (args.workspaceId) {
    if (!discoverable.includes(args.workspaceId)) {
      return { columnKey, items: [], nextCursor: null, hasMore: false, pageSize, meta: { scanned: 0, batches: 0, ms: 0 } };
    }
    workspaceIds = [args.workspaceId];
  }
  if (workspaceIds.length === 0) {
    return { columnKey, items: [], nextCursor: null, hasMore: false, pageSize, meta: { scanned: 0, batches: 0, ms: 0 } };
  }

  const todayStartUtc = utcMidnightForYmd(ymdInTimezone(tz));
  const completedSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const classifyCtx: ClassifyContext = {
    viewerUserId: args.userId,
    prefs,
    catalog,
    todayStartUtc,
    completedSince,
  };

  const clientCursor = decodeCursor(args.cursor);
  const orderBy =
    columnKey === 'recentlyCompleted'
      ? ([{ completedAt: 'desc' as const }, { id: 'desc' as const }] as const)
      : ([{ updatedAt: 'desc' as const }, { id: 'desc' as const }] as const);

  const matched: Array<{ row: Row; input: MyWorkClassifyInput }> = [];
  let scanned = 0;
  let batches = 0;
  /** Resume after last emitted client cursor (SQL-side) — no silent truncation. */
  let resumeAfter: CursorPayload | null = clientCursor;
  let exhausted = false;

  while (matched.length < pageSize + 1 && batches < MAX_SCAN_BATCHES) {
    batches += 1;
    const where: Record<string, unknown> = {
      AND: [
        buildCandidateWhere({
          columnKey,
          userId: args.userId,
          workspaceIds,
          completedSince,
        }),
      ],
    };

    if (resumeAfter) {
      const t = new Date(resumeAfter.t);
      if (columnKey === 'recentlyCompleted') {
        (where.AND as unknown[]).push({
          OR: [
            { completedAt: { lt: t } },
            { AND: [{ completedAt: t }, { id: { lt: resumeAfter.id } }] },
          ],
        });
      } else {
        (where.AND as unknown[]).push({
          OR: [
            { updatedAt: { lt: t } },
            { AND: [{ updatedAt: t }, { id: { lt: resumeAfter.id } }] },
          ],
        });
      }
    }

    const rows = (await prisma.activity.findMany({
      where: where as any,
      take: SCAN_BATCH,
      orderBy: orderBy as any,
      select: rowSelect,
    })) as Row[];

    if (rows.length === 0) {
      exhausted = true;
      break;
    }

    scanned += rows.length;
    const last = rows[rows.length - 1];
    const lastInput = toClassifyInput(last);
    resumeAfter = {
      t: sortKey(columnKey, last, lastInput).t.toISOString(),
      id: last.id,
    };

    for (const row of rows) {
      const input = toClassifyInput(row);
      const primary = primaryMyWorkColumn(input, classifyCtx);
      if (primary !== columnKey) continue;
      if (!passesToolbarFilters(input, { ...args, todayStartUtc })) continue;
      matched.push({ row, input });
      if (matched.length >= pageSize + 1) break;
    }

    if (rows.length < SCAN_BATCH) {
      exhausted = true;
      break;
    }
  }

  if (batches >= MAX_SCAN_BATCHES && matched.length < pageSize + 1) {
    console.warn(
      `[my-work-columns] scan safety valve hit column=${columnKey} scanned=${scanned} user=${args.userId}`,
    );
  }

  const pageSlice = matched.slice(0, pageSize);
  const hasMore = matched.length > pageSize || (!exhausted && matched.length >= pageSize);

  const userIds = new Set<string>();
  for (const c of pageSlice) {
    if (c.row.assignee?.id) userIds.add(c.row.assignee.id);
    if (c.row.reporter?.id) userIds.add(c.row.reporter.id);
  }
  const avatarMap = await loadAvatarMetaByUserIds([...userIds]);

  const items: MyWorkColumnCard[] = pageSlice.map(({ row, input }) => ({
    id: row.id,
    canonicalPath: activityDetailPath(row.workspace.slug, row.key),
    activityKey: row.key,
    title: row.summary,
    workspaceId: row.workspaceId,
    workspaceName: row.workspace.name,
    statusKey: row.currentStatus.key,
    statusName: row.currentStatus.name,
    statusCategory: String(row.currentStatus.category),
    activityType: row.activityType
      ? {
          key: row.activityType.key,
          name: row.activityType.name,
          icon: row.activityType.icon,
          color: row.activityType.color,
        }
      : null,
    assignee: row.assignee ? nullableUserLite(row.assignee, avatarMap) : null,
    reporter: row.reporter ? nullableUserLite(row.reporter, avatarMap) : null,
    reporterId: row.reporterId,
    priorityKey: row.priorityOption?.key ?? null,
    priorityName: row.priorityOption?.name ?? null,
    dueDateIso: row.dueDate ? row.dueDate.toISOString() : null,
    updatedAtIso: row.updatedAt.toISOString(),
    completedAtIso: row.completedAt ? row.completedAt.toISOString() : null,
    spentMinutes: (row.spentDirectMinutes || 0) + (row.spentChildrenMinutes || 0),
    activeSessionStartedAt: row.workSessions?.[0]?.startedAt?.toISOString() ?? null,
    columnKey,
    waitingReason: columnKey === 'waiting' ? waitingReasonFor(input, args.userId) : null,
  }));

  let nextCursor: string | null = null;
  if (hasMore && pageSlice.length > 0) {
    const last = pageSlice[pageSlice.length - 1];
    const sk = sortKey(columnKey, last.row, last.input);
    nextCursor = encodeCursor(sk.t, sk.id);
  }

  return {
    columnKey,
    items,
    nextCursor,
    hasMore,
    pageSize,
    meta: { scanned, batches, ms: Date.now() - started },
  };
}

export function isMyWorkColumnKey(value: string): value is MyWorkColumnKey {
  return (MY_WORK_COLUMN_KEYS as string[]).includes(value);
}
