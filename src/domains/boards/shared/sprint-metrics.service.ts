import { ActivityStatusCategory, SprintStatus } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getStoryPointsForActivities } from '../../activities/shared/story-points.service.js';
import { SprintServiceError } from './sprints.service.js';

async function loadScrumBoard(boardId: string) {
  const board = await prisma.board.findUnique({
    where: { id: boardId },
    include: { workspace: { select: { id: true, lifecycleStatus: true } } },
  });
  if (!board || board.workspace.lifecycleStatus === 'ARCHIVED') {
    throw new SprintServiceError('Board not found', 'BOARD_NOT_FOUND', 404);
  }
  if (board.type !== 'SCRUM') {
    throw new SprintServiceError('Board is not a SCRUM board', 'NOT_SCRUM_BOARD', 400);
  }
  return board;
}

function isActivityDone(activity: {
  completedAt: Date | null;
  currentStatus: { category: ActivityStatusCategory };
}): boolean {
  return activity.currentStatus.category === ActivityStatusCategory.DONE || activity.completedAt != null;
}

function mapTypeKey(key: string): string {
  const k = key.toLowerCase();
  if (k.includes('bug')) return 'bug';
  if (k.includes('story')) return 'story';
  if (k.includes('feature')) return 'feature';
  return 'task';
}

function resolvePoints(
  sprintStatus: SprintStatus,
  snapshot: number | null,
  livePoints: number,
): number {
  if (sprintStatus === SprintStatus.COMPLETED) {
    return snapshot ?? 0;
  }
  if (sprintStatus === SprintStatus.ACTIVE) {
    return snapshot ?? livePoints;
  }
  return snapshot ?? livePoints;
}

function durationWeeksFromDates(start: Date | null, end: Date | null): number {
  if (!start || !end) return 2;
  const ms = end.getTime() - start.getTime();
  const weeks = Math.round(ms / (7 * 24 * 60 * 60 * 1000));
  return weeks > 0 ? weeks : 2;
}

/** Live lists: removedAt null. COMPLETED sprint metrics: all memberships on that sprint (NG-505 Q-F1 A). */
function membershipWhereForMetrics(sprintId: string, sprintStatus: SprintStatus) {
  if (sprintStatus === SprintStatus.COMPLETED) {
    return { sprintId };
  }
  return { sprintId, removedAt: null };
}

type MetricRow = {
  typeKey: string;
  typeLabel: string;
  points: number;
  done: boolean;
  committedAtStart: boolean;
  addedAfterStart: boolean;
};

export type CommittedPerformanceBucketsDto = {
  committedTasks: number;
  creepTasks: number;
  committedCompleted: number;
  committedNotCompleted: number;
  creepCompleted: number;
  creepNotCompleted: number;
  committedCompletedPct: number;
  committedNotCompletedPct: number;
  creepCompletedPct: number;
  creepNotCompletedPct: number;
  total: number;
};

function addToBuckets(
  buckets: {
    committedCompleted: number;
    committedNotCompleted: number;
    creepCompleted: number;
    creepNotCompleted: number;
  },
  committed: boolean,
  creep: boolean,
  done: boolean,
  amount: number,
) {
  if (committed) {
    if (done) buckets.committedCompleted += amount;
    else buckets.committedNotCompleted += amount;
  } else if (creep) {
    if (done) buckets.creepCompleted += amount;
    else buckets.creepNotCompleted += amount;
  } else {
    if (done) buckets.committedCompleted += amount;
    else buckets.committedNotCompleted += amount;
  }
}

function finalizeBuckets(raw: {
  committedCompleted: number;
  committedNotCompleted: number;
  creepCompleted: number;
  creepNotCompleted: number;
}): CommittedPerformanceBucketsDto {
  const committedTasks = raw.committedCompleted + raw.committedNotCompleted;
  const creepTasks = raw.creepCompleted + raw.creepNotCompleted;
  const total = Math.max(1, committedTasks + creepTasks);
  return {
    committedTasks,
    creepTasks,
    ...raw,
    committedCompletedPct: (raw.committedCompleted / total) * 100,
    committedNotCompletedPct: (raw.committedNotCompleted / total) * 100,
    creepCompletedPct: (raw.creepCompleted / total) * 100,
    creepNotCompletedPct: (raw.creepNotCompleted / total) * 100,
    total,
  };
}

function buildCommittedDual(rows: MetricRow[]) {
  const act = {
    committedCompleted: 0,
    committedNotCompleted: 0,
    creepCompleted: 0,
    creepNotCompleted: 0,
  };
  const pts = { ...act };

  for (const r of rows) {
    const committed = r.committedAtStart;
    const creep = r.addedAfterStart;
    addToBuckets(act, committed, creep, r.done, 1);
    addToBuckets(pts, committed, creep, r.done, r.points);
  }

  return {
    activities: finalizeBuckets(act),
    storyPoints: finalizeBuckets(pts),
  };
}

function buildMetricsFromRows(rows: MetricRow[]) {
  const totalScopePoints = rows.reduce((s, r) => s + r.points, 0);
  const completedRows = rows.filter((r) => r.done);
  const completedStoryPoints = completedRows.reduce((s, r) => s + r.points, 0);
  const velocityPct = totalScopePoints > 0 ? (completedStoryPoints / totalScopePoints) * 100 : 0;
  const taskCompletionPct = rows.length > 0 ? (completedRows.length / rows.length) * 100 : 0;

  const typeMap = new Map<
    string,
    { label: string; total: number; completed: number; totalPoints: number; completedPoints: number }
  >();
  for (const r of rows) {
    const cur = typeMap.get(r.typeKey) ?? {
      label: r.typeLabel,
      total: 0,
      completed: 0,
      totalPoints: 0,
      completedPoints: 0,
    };
    cur.total += 1;
    cur.totalPoints += r.points;
    if (r.done) {
      cur.completed += 1;
      cur.completedPoints += r.points;
    }
    typeMap.set(r.typeKey, cur);
  }

  const performanceByType = [...typeMap.entries()].map(([type, v]) => ({
    type,
    label: v.label,
    completed: v.completed,
    total: v.total,
    completedPoints: v.completedPoints,
    totalPoints: v.totalPoints,
    points: v.completedPoints,
    rate: v.total > 0 ? (v.completed / v.total) * 100 : 0,
    ratePoints: v.totalPoints > 0 ? (v.completedPoints / v.totalPoints) * 100 : 0,
  }));

  return {
    totalScopePoints,
    completedStoryPoints,
    velocityPct,
    taskCompletionPct,
    performanceByType,
    committedPerformance: buildCommittedDual(rows),
    totalTaskCount: rows.length,
  };
}

const membershipActivitySelect = {
  id: true,
  completedAt: true,
  activityType: { select: { key: true, name: true } },
  currentStatus: { select: { category: true } },
} as const;

async function loadMetricRowsForSprint(
  sprintId: string,
  sprintStatus: SprintStatus,
): Promise<MetricRow[]> {
  const memberships = await prisma.sprintActivity.findMany({
    where: membershipWhereForMetrics(sprintId, sprintStatus),
    include: { activity: { select: membershipActivitySelect } },
  });

  const livePoints = await getStoryPointsForActivities(memberships.map((m) => m.activity.id));

  return memberships.map((m) => {
    const live = livePoints.get(m.activity.id) ?? 0;
    const points = resolvePoints(sprintStatus, m.storyPointsSnapshot, live);
    const done = isActivityDone(m.activity) || m.completedAt != null;
    return {
      typeKey: mapTypeKey(m.activity.activityType.key),
      typeLabel: m.activity.activityType.name,
      points,
      done,
      committedAtStart: m.committedAtStart,
      addedAfterStart: m.addedAfterStart,
    };
  });
}

export type SprintMetricsOverviewDto = {
  avgVelocity: number;
  overallCompletionPct: number;
  overallCompletionPointsPct: number;
  totalSprints: number;
  completedSprints: number;
  teamSize: number;
};

export type SprintMetricsDto = {
  sprintId: string;
  name: string;
  status: string;
  goal: string | null;
  durationWeeks: number;
  velocityPoints: number;
  totalScopePoints: number;
  completionRate: number;
  completionRatePoints: number;
  teamSize: number;
  totalTaskCount: number;
  totalStoryPoints: number;
  completedStoryPoints: number;
  velocityPct: number;
  taskCompletionPct: number;
  performanceByType: Array<{
    type: string;
    label: string;
    completed: number;
    total: number;
    completedPoints: number;
    totalPoints: number;
    points: number;
    rate: number;
    ratePoints: number;
  }>;
  committedPerformance: {
    activities: CommittedPerformanceBucketsDto;
    storyPoints: CommittedPerformanceBucketsDto;
  };
};

export async function getBoardSprintMetricsOverview(boardId: string): Promise<SprintMetricsOverviewDto> {
  const board = await loadScrumBoard(boardId);

  const [sprints, teamSize] = await Promise.all([
    prisma.sprint.findMany({ where: { boardId }, select: { id: true, status: true } }),
    prisma.workspaceMembership.count({ where: { workspaceId: board.workspaceId } }),
  ]);

  const completedSprints = sprints.filter((s) => s.status === SprintStatus.COMPLETED);

  let doneActivities = 0;
  let scopeActivities = 0;
  let donePoints = 0;
  let scopePoints = 0;
  let velocitySum = 0;

  for (const sprint of sprints) {
    const rows = await loadMetricRowsForSprint(sprint.id, sprint.status);
    for (const r of rows) {
      scopeActivities += 1;
      scopePoints += r.points;
      if (r.done) {
        doneActivities += 1;
        donePoints += r.points;
        if (sprint.status === SprintStatus.COMPLETED) {
          velocitySum += r.points;
        }
      }
    }
  }

  const avgVelocity =
    completedSprints.length > 0 ? velocitySum / completedSprints.length : 0;
  const overallCompletionPct =
    scopeActivities > 0 ? (doneActivities / scopeActivities) * 100 : 0;
  const overallCompletionPointsPct =
    scopePoints > 0 ? (donePoints / scopePoints) * 100 : 0;

  return {
    avgVelocity: Math.round(avgVelocity * 10) / 10,
    overallCompletionPct: Math.round(overallCompletionPct),
    overallCompletionPointsPct: Math.round(overallCompletionPointsPct),
    totalSprints: sprints.length,
    completedSprints: completedSprints.length,
    teamSize,
  };
}

export async function getSprintMetrics(sprintId: string): Promise<SprintMetricsDto> {
  const sprint = await prisma.sprint.findUnique({
    where: { id: sprintId },
    include: {
      board: { include: { workspace: { select: { id: true, lifecycleStatus: true } } } },
    },
  });
  if (!sprint || sprint.board.workspace.lifecycleStatus === 'ARCHIVED') {
    throw new SprintServiceError('Sprint not found', 'SPRINT_NOT_FOUND', 404);
  }

  const teamSize = await prisma.workspaceMembership.count({
    where: { workspaceId: sprint.board.workspaceId },
  });

  const rows = await loadMetricRowsForSprint(sprint.id, sprint.status);
  const metrics = buildMetricsFromRows(rows);

  return {
    sprintId: sprint.id,
    name: sprint.name,
    status: sprint.status,
    goal: sprint.goal,
    durationWeeks: durationWeeksFromDates(sprint.startDate, sprint.endDate),
    velocityPoints: metrics.completedStoryPoints,
    totalScopePoints: metrics.totalScopePoints,
    completionRate: Math.round(metrics.taskCompletionPct),
    completionRatePoints: Math.round(metrics.velocityPct),
    teamSize,
    totalTaskCount: metrics.totalTaskCount,
    totalStoryPoints: metrics.totalScopePoints,
    completedStoryPoints: metrics.completedStoryPoints,
    velocityPct: Math.round(metrics.velocityPct),
    taskCompletionPct: Math.round(metrics.taskCompletionPct),
    performanceByType: metrics.performanceByType,
    committedPerformance: metrics.committedPerformance,
  };
}
