import { activityDetailPath } from '../../../platform/routing/canonical-path.js';
import {
  ActivityEventType,
  type ActivityStatusCategory,
} from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  currentStatusDwellMs,
  cycleTimeMsFromTimeline,
  medianSorted,
  statusCategoryTimeline,
  type StatusTimelineEvent,
} from './activity-dwell.service.js';

const MS_PER_DAY = 86400000;

/** NG-508 — cap in-memory insights cohort (unbounded findMany was a POC memory risk). */
const INSIGHTS_MAX_ACTIVITIES = 10_000;

function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Last `dayCount` UTC calendar days ending today (UTC), oldest first. NG-016: use instance default TZ when Workspace has none. */
export function lastCalendarDayKeysUtc(now: Date, dayCount: number): string[] {
  const keys: string[] = [];
  for (let i = dayCount - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i, 12));
    keys.push(utcDayKey(d));
  }
  return keys;
}

function isCancelledKey(key: string | null | undefined): boolean {
  return key === 'CANCELLED';
}

function isDoneCategory(category: ActivityStatusCategory | string): boolean {
  return category === 'DONE';
}

/** In-flight cohort for Status flow + Q4.8 (excludes DONE, CANCELLED key, archived workspace handled caller). */
export function isInFlightStatus(category: ActivityStatusCategory, key: string | null): boolean {
  if (isCancelledKey(key)) return false;
  if (isDoneCategory(category)) return false;
  return true;
}

function formatDurationLabel(medianMs: number | null): { value: number | null; unit: 'hours' | 'days'; label: string } {
  if (medianMs == null || !Number.isFinite(medianMs)) {
    return { value: null, unit: 'days', label: '—' };
  }
  const hours = medianMs / (1000 * 60 * 60);
  if (hours < 24) {
    const v = Math.round(hours * 10) / 10;
    return { value: v, unit: 'hours', label: `${v}h` };
  }
  const days = medianMs / MS_PER_DAY;
  const v = Math.round(days * 10) / 10;
  return { value: v, unit: 'days', label: `${v}d` };
}

export type WorkspaceInsightsV1 = {
  version: 'insights.v1';
  aggregationTimezone: string;
  excludedActivitiesCount: number;
  dataQualityWarnings: string[];
  attention: {
    blocked: { count: number; examples: { id: string; key: string; summary: string; dwellLabel: string }[] };
    aging: { count: number; examples: { id: string; key: string; summary: string; dwellLabel: string }[] };
    highPriorityAtRisk: { count: number; examples: { id: string; key: string; summary: string; dwellLabel: string }[] };
  };
  deliveryHealth: {
    windowDays: number;
    medianCycleTime: { value: number | null; unit: 'hours' | 'days'; label: string };
    throughput: number;
    medianLeadTime: { value: number | null; unit: 'hours' | 'days'; label: string };
  };
  agingActivities: {
    id: string;
    key: string;
    summary: string;
    statusName: string;
    statusCategory: string;
    statusColor: string | null;
    daysInStatus: number;
  }[];
  statusFlow: {
    statusId: string;
    statusKey: string;
    statusName: string;
    /** `ActivityStatus.category` — UI uses category **text** color for bar fill (not light badge background). */
    statusCategory: string;
    medianDwellMs: number | null;
    medianDwellLabel: string;
    activityCount: number;
  }[];
  highPriorityActivities: { id: string; key: string; summary: string; statusName: string; category: string; blocked: boolean }[];
  completionTrend: { day: string; completed: number }[];
};

export async function getWorkspaceInsightsV1(workspaceId: string, now: Date = new Date()): Promise<WorkspaceInsightsV1> {
  const warnings: string[] = [];
  let excludedActivitiesCount = 0;

  const [workspace, instanceTz] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, slug: true, lifecycleStatus: true },
    }),
    prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { defaultTimezone: true },
    }),
  ]);

  if (!workspace) {
    throw Object.assign(new Error('Workspace not found'), { statusCode: 404 });
  }
  if (workspace.lifecycleStatus === 'ARCHIVED') {
    throw Object.assign(new Error('Workspace is archived'), { statusCode: 403 });
  }

  const aggregationTimezone = instanceTz?.defaultTimezone || 'UTC';

  const activityTotal = await prisma.activity.count({ where: { workspaceId } });
  if (activityTotal > INSIGHTS_MAX_ACTIVITIES) {
    warnings.push(
      `Insights computed on ${INSIGHTS_MAX_ACTIVITIES} most recently updated activities (${activityTotal} total in workspace).`,
    );
  }

  const activities = await prisma.activity.findMany({
    where: { workspaceId },
    orderBy: { updatedAt: 'desc' },
    take: INSIGHTS_MAX_ACTIVITIES,
    select: {
      id: true,
      key: true,
      summary: true,
      createdAt: true,
      updatedAt: true,
      completedAt: true,
      currentStatusId: true,
      currentStatus: { select: { id: true, key: true, name: true, category: true, color: true } },
    },
  });

  const activityIds = activities.map((a) => a.id);
  const eventsByActivity = new Map<string, StatusTimelineEvent[]>();

  if (activityIds.length > 0) {
    const events = await prisma.activityEvent.findMany({
      where: {
        activityId: { in: activityIds },
        type: { in: [ActivityEventType.CREATED, ActivityEventType.STATUS_CHANGED] },
      },
      select: { activityId: true, type: true, toValue: true, createdAt: true },
      orderBy: [{ activityId: 'asc' }, { createdAt: 'asc' }],
    });
    for (const e of events) {
      const list = eventsByActivity.get(e.activityId) || [];
      list.push({ createdAt: e.createdAt, type: e.type, toValue: e.toValue });
      eventsByActivity.set(e.activityId, list);
    }
  }

  const dwellByActivity = new Map<
    string,
    { dwellMs: number | null; incomplete: boolean }
  >();
  for (const a of activities) {
    const ev = eventsByActivity.get(a.id) || [];
    const r = currentStatusDwellMs(ev, a.currentStatusId, now);
    dwellByActivity.set(a.id, { dwellMs: r.dwellMs, incomplete: r.incompleteHistory });
    if (r.incompleteHistory) {
      excludedActivitiesCount += 1;
      if (!warnings.includes('INCOMPLETE_STATUS_HISTORY')) warnings.push('INCOMPLETE_STATUS_HISTORY');
    }
  }

  const priorityField = await prisma.fieldDefinition.findUnique({
    where: { key: 'PRIORITY' },
    select: { id: true },
  });
  let highPriorityActivityIds = new Set<string>();
  if (priorityField) {
    const highOpts = await prisma.fieldOption.findMany({
      where: { fieldId: priorityField.id, key: { in: ['HIGH', 'HIGHEST'] } },
      select: { id: true },
    });
    const optIds = highOpts.map((o) => o.id);
    if (optIds.length > 0) {
      const vals = await prisma.activityFieldValue.findMany({
        where: { fieldId: priorityField.id, activityId: { in: activityIds }, optionId: { in: optIds } },
        select: { activityId: true },
      });
      highPriorityActivityIds = new Set(vals.map((v) => v.activityId));
    }
  }

  const blocked = activities.filter((a) => a.currentStatus.category === 'BLOCKED');
  const blockedSorted = [...blocked].sort((a, b) => {
    const da = dwellByActivity.get(a.id)?.dwellMs ?? 0;
    const db = dwellByActivity.get(b.id)?.dwellMs ?? 0;
    return db - da;
  });
  const blockedExamples = blockedSorted.slice(0, 3).map((a) => ({
    id: a.id,
    canonicalPath: activityDetailPath(workspace.slug, a.key),
    key: a.key,
    summary: a.summary,
    dwellLabel: formatDurationLabel(dwellByActivity.get(a.id)?.dwellMs ?? null).label,
  }));

  const agingFilter = (a: (typeof activities)[0]) =>
    ['IN_PROGRESS', 'WAITING', 'BLOCKED'].includes(a.currentStatus.category) &&
    (dwellByActivity.get(a.id)?.dwellMs ?? 0) > 5 * MS_PER_DAY;
  const aging = activities.filter(agingFilter);
  const agingSorted = [...aging].sort(
    (a, b) => (dwellByActivity.get(b.id)?.dwellMs ?? 0) - (dwellByActivity.get(a.id)?.dwellMs ?? 0)
  );
  const agingExamples = agingSorted.slice(0, 3).map((a) => ({
    id: a.id,
    canonicalPath: activityDetailPath(workspace.slug, a.key),
    key: a.key,
    summary: a.summary,
    dwellLabel: formatDurationLabel(dwellByActivity.get(a.id)?.dwellMs ?? null).label,
  }));

  const b3Filter = (a: (typeof activities)[0]) => {
    if (!highPriorityActivityIds.has(a.id)) return false;
    const cat = a.currentStatus.category;
    const key = a.currentStatus.key;
    if (isDoneCategory(cat) || isCancelledKey(key)) return false;
    const dwell = dwellByActivity.get(a.id)?.dwellMs ?? 0;
    return dwell > 3 * MS_PER_DAY || cat === 'BLOCKED';
  };
  const b3 = activities.filter(b3Filter);
  const b3Sorted = [...b3].sort((a, b) => {
    if (a.currentStatus.category === 'BLOCKED' && b.currentStatus.category !== 'BLOCKED') return -1;
    if (b.currentStatus.category === 'BLOCKED' && a.currentStatus.category !== 'BLOCKED') return 1;
    const da = dwellByActivity.get(a.id)?.dwellMs ?? 0;
    const db = dwellByActivity.get(b.id)?.dwellMs ?? 0;
    if (db !== da) return db - da;
    return a.updatedAt.getTime() - b.updatedAt.getTime();
  });
  const b3Examples = b3Sorted.slice(0, 3).map((a) => ({
    id: a.id,
    canonicalPath: activityDetailPath(workspace.slug, a.key),
    key: a.key,
    summary: a.summary,
    dwellLabel: formatDurationLabel(dwellByActivity.get(a.id)?.dwellMs ?? null).label,
  }));

  const dayKeys = lastCalendarDayKeysUtc(now, 7);
  const oldestDay = dayKeys[0]!;
  const newestDay = dayKeys[dayKeys.length - 1]!;
  const rangeStart = new Date(`${oldestDay}T00:00:00.000Z`);
  const rangeEnd = new Date(`${newestDay}T23:59:59.999Z`);

  /** Throughput / lead / cycle cohort: `completedAt` in rolling UTC window (reopen clears `completedAt`). Exclude cancel key. */
  const completedInWindow = activities.filter((a) => {
    if (!a.completedAt) return false;
    if (a.completedAt < rangeStart || a.completedAt > rangeEnd) return false;
    if (isCancelledKey(a.currentStatus.key)) return false;
    return true;
  });

  const cycleMsList: number[] = [];
  for (const a of completedInWindow) {
    const ev = eventsByActivity.get(a.id) || [];
    const tl = statusCategoryTimeline(ev);
    const { cycleMs, excludedNoInProgress } = cycleTimeMsFromTimeline(tl, now);
    if (excludedNoInProgress) continue;
    if (cycleMs != null) cycleMsList.push(cycleMs);
  }
  cycleMsList.sort((x, y) => x - y);
  const medianCycle = medianSorted(cycleMsList);

  const leadMsList = completedInWindow
    .map((a) => (a.completedAt ? a.completedAt.getTime() - a.createdAt.getTime() : null))
    .filter((v): v is number => v != null && Number.isFinite(v));
  leadMsList.sort((x, y) => x - y);
  const medianLead = medianSorted(leadMsList);

  const trendMap = new Map<string, number>();
  for (const k of dayKeys) trendMap.set(k, 0);
  for (const a of completedInWindow) {
    if (!a.completedAt) continue;
    const dk = utcDayKey(a.completedAt);
    if (trendMap.has(dk)) trendMap.set(dk, (trendMap.get(dk) || 0) + 1);
  }
  const completionTrend = dayKeys.map((day) => ({ day, completed: trendMap.get(day) || 0 }));

  const agingTable = activities
    .filter((a) => ['IN_PROGRESS', 'WAITING', 'BLOCKED'].includes(a.currentStatus.category))
    .sort((a, b) => (dwellByActivity.get(b.id)?.dwellMs ?? 0) - (dwellByActivity.get(a.id)?.dwellMs ?? 0))
    .slice(0, 5)
    .map((a) => ({
      id: a.id,
      canonicalPath: activityDetailPath(workspace.slug, a.key),
      key: a.key,
      summary: a.summary,
      statusName: a.currentStatus.name,
      statusCategory: a.currentStatus.category,
      statusColor: a.currentStatus.color,
      daysInStatus: Math.round(((dwellByActivity.get(a.id)?.dwellMs ?? 0) / MS_PER_DAY) * 10) / 10,
    }));

  const inFlight = activities.filter((a) => isInFlightStatus(a.currentStatus.category, a.currentStatus.key));
  const dwellByStatus = new Map<string, number[]>();
  for (const a of inFlight) {
    const d = dwellByActivity.get(a.id)?.dwellMs;
    if (d == null || d < 0) continue;
    const sid = a.currentStatusId;
    const arr = dwellByStatus.get(sid) || [];
    arr.push(d);
    dwellByStatus.set(sid, arr);
  }
  const statusMeta = new Map(inFlight.map((a) => [a.currentStatusId, a.currentStatus]));
  const statusFlow = [...dwellByStatus.entries()].map(([statusId, arr]) => {
    arr.sort((x, y) => x - y);
    const med = medianSorted(arr);
    const meta = statusMeta.get(statusId)!;
    return {
      statusId,
      statusKey: meta.key,
      statusName: meta.name,
      statusCategory: meta.category,
      medianDwellMs: med,
      medianDwellLabel: formatDurationLabel(med).label,
      activityCount: arr.length,
    };
  });
  statusFlow.sort((a, b) => b.activityCount - a.activityCount);

  const hpList = activities
    .filter((a) => {
      if (!highPriorityActivityIds.has(a.id)) return false;
      const cat = a.currentStatus.category;
      const key = a.currentStatus.key;
      if (isDoneCategory(cat) || isCancelledKey(key)) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.currentStatus.category === 'BLOCKED' && b.currentStatus.category !== 'BLOCKED') return -1;
      if (b.currentStatus.category === 'BLOCKED' && a.currentStatus.category !== 'BLOCKED') return 1;
      const da = dwellByActivity.get(a.id)?.dwellMs ?? 0;
      const db = dwellByActivity.get(b.id)?.dwellMs ?? 0;
      if (db !== da) return db - da;
      return a.updatedAt.getTime() - b.updatedAt.getTime();
    })
    .slice(0, 5)
    .map((a) => ({
      id: a.id,
      canonicalPath: activityDetailPath(workspace.slug, a.key),
      key: a.key,
      summary: a.summary,
      statusName: a.currentStatus.name,
      category: a.currentStatus.category,
      blocked: a.currentStatus.category === 'BLOCKED',
    }));

  return {
    version: 'insights.v1',
    aggregationTimezone,
    excludedActivitiesCount,
    dataQualityWarnings: warnings,
    attention: {
      blocked: { count: blocked.length, examples: blockedExamples },
      aging: { count: aging.length, examples: agingExamples },
      highPriorityAtRisk: { count: b3.length, examples: b3Examples },
    },
    deliveryHealth: {
      windowDays: 7,
      medianCycleTime: formatDurationLabel(medianCycle),
      throughput: completedInWindow.length,
      medianLeadTime: formatDurationLabel(medianLead),
    },
    agingActivities: agingTable,
    statusFlow,
    highPriorityActivities: hpList,
    completionTrend,
  };
}
