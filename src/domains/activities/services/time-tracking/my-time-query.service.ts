import { activityDetailPath } from '../../../../platform/routing/canonical-path.js';
import prisma from '../../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../../platform/authz/workspace-authz.service.js';
import {
  getDailyHoursMinutes,
  getWorkingCalendarView,
} from '../../../identity/services/working-calendar.service.js';

export type MyTimeQueryInput = {
  actorUserId: string;
  globalRole?: string;
  from: string;
  to: string;
  workspaceId?: string | null;
};

export type MyTimeEntrySlice = {
  id: string;
  minutes: number;
  startMinute: number | null;
  version: number;
  description: string | null;
};

export type MyTimeActivityDay = {
  totalMinutes: number;
  entries: MyTimeEntrySlice[];
};

export type MyTimeActivityRow = {
  id: string;
  canonicalPath: string;
  key: string;
  summary: string;
  workspaceId: string;
  workspaceName: string;
  workspaceKey: string;
  activityTypeColor: string | null;
  activityTypeIcon: string | null;
  activityTypeName: string | null;
  days: Record<string, MyTimeActivityDay>;
};

export type MyTimeWorkspaceOption = {
  id: string;
  name: string;
  key: string;
};

export type MyTimeQueryResult = {
  from: string;
  to: string;
  periodTotalMinutes: number;
  dayTotals: Record<string, number>;
  activities: MyTimeActivityRow[];
  workspaces: MyTimeWorkspaceOption[];
  dailyHoursMinutes: number;
  workingDays: number[];
};

class MyTimeQueryError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MyTimeQueryError';
    this.statusCode = statusCode;
  }
}

function assertYmd(s: string, label: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new MyTimeQueryError(`${label} must be YYYY-MM-DD`);
  }
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new MyTimeQueryError(`Invalid ${label}`);
  }
}

function workDateToYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export { MyTimeQueryError };

export async function queryMyTime(input: MyTimeQueryInput): Promise<MyTimeQueryResult> {
  assertYmd(input.from, 'from');
  assertYmd(input.to, 'to');
  if (input.to < input.from) throw new MyTimeQueryError('to must be on or after from');

  const fromDate = new Date(`${input.from}T00:00:00.000Z`);
  const toDate = new Date(`${input.to}T00:00:00.000Z`);

  const readableIds = await listDiscoverableWorkspaceIds(input.actorUserId, input.globalRole);
  const readableSet = new Set(readableIds);

  let workspaceFilter: string[] = readableIds;
  if (input.workspaceId) {
    if (!readableSet.has(input.workspaceId)) {
      throw new MyTimeQueryError('Workspace not accessible', 403);
    }
    workspaceFilter = [input.workspaceId];
  }

  const [entries, workspaceRows, calendar, dailyHoursMinutes] = await Promise.all([
    prisma.timeEntry.findMany({
      where: {
        authorUserId: input.actorUserId,
        deletedAt: null,
        workDate: { gte: fromDate, lte: toDate },
        activity: {
          deletedAt: null,
          workspaceId: { in: workspaceFilter },
        },
      },
      select: {
        id: true,
        activityId: true,
        workDate: true,
        minutes: true,
        startMinute: true,
        version: true,
        description: true,
        activity: {
          select: {
            id: true,
            key: true,
            summary: true,
            workspaceId: true,
            workspace: { select: { id: true, name: true, slug: true } },
            activityType: { select: { color: true, icon: true, name: true } },
          },
        },
      },
      orderBy: [{ activityId: 'asc' }, { workDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.workspace.findMany({
      where: { id: { in: readableIds } },
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    }),
    getWorkingCalendarView(),
    getDailyHoursMinutes(),
  ]);

  const dayTotals: Record<string, number> = {};
  const activityMap = new Map<string, MyTimeActivityRow>();

  for (const row of entries) {
    const ymd = workDateToYmd(row.workDate);
    dayTotals[ymd] = (dayTotals[ymd] || 0) + row.minutes;

    let act = activityMap.get(row.activityId);
    if (!act) {
      act = {
        id: row.activity.id,
        canonicalPath: activityDetailPath(row.activity.workspace.slug, row.activity.key),
        key: row.activity.key,
        summary: row.activity.summary,
        workspaceId: row.activity.workspaceId,
        workspaceName: row.activity.workspace.name,
        workspaceKey: row.activity.workspace.slug,
        activityTypeColor: row.activity.activityType?.color ?? null,
        activityTypeIcon: row.activity.activityType?.icon ?? null,
        activityTypeName: row.activity.activityType?.name ?? null,
        days: {},
      };
      activityMap.set(row.activityId, act);
    }

    if (!act.days[ymd]) {
      act.days[ymd] = { totalMinutes: 0, entries: [] };
    }
    const day = act.days[ymd];
    day.totalMinutes += row.minutes;
    day.entries.push({
      id: row.id,
      minutes: row.minutes,
      startMinute: row.startMinute,
      version: row.version,
      description: row.description,
    });
  }

  const periodTotalMinutes = Object.values(dayTotals).reduce((s, n) => s + n, 0);

  const activities = [...activityMap.values()].sort((a, b) => {
    const w = a.workspaceName.localeCompare(b.workspaceName);
    if (w !== 0) return w;
    return a.key.localeCompare(b.key);
  });

  return {
    from: input.from,
    to: input.to,
    periodTotalMinutes,
    dayTotals,
    activities,
    workspaces: workspaceRows.map((w) => ({ id: w.id, name: w.name, key: w.slug })),
    dailyHoursMinutes,
    workingDays: calendar.workingDays,
  };
}