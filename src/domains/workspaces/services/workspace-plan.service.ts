import type { ActivityStatusCategory } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

/** UTC calendar day YYYY-MM-DD for API / plan bars (matches activity PATCH semantics). */
export function toYmdUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseYmdToUtcNoon(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map((x) => parseInt(x, 10));
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0, 0));
}

export type PlanActivityDto = {
  id: string;
  key: string;
  summary: string;
  parentId: string | null;
  activityTypeKey: string;
  activityTypeName: string;
  activityTypeIcon: string;
  activityTypeColor: string;
  statusCategory: ActivityStatusCategory;
  assigneeId: string | null;
  assigneeLabel: string;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  innerProgressPct: number;
  children: PlanActivityDto[];
};

export type PlanMarkerMilestoneDto = {
  id: string;
  name: string;
  description: string;
  targetDate: string;
  lineColor: string;
};

export type PlanMarkerReleaseDto = {
  id: string;
  name: string;
  description: string;
  startDate: string;
  releaseDate: string;
  lineColor: string;
  driver: { id: string; email: string | null; fullName: string | null } | null;
};

export type WorkspacePlanV1Dto = {
  version: 1;
  timelineStart: string;
  timelineEnd: string;
  kpis: {
    /** All activities in the workspace (plan tree); not limited to dated rows. */
    totalPlan: number;
    todo: number;
    inProgress: number;
    blocked: number;
    waiting: number;
    completed: number;
    overallProgressPct: number;
  };
  activities: PlanActivityDto[];
  milestones: PlanMarkerMilestoneDto[];
  releases: PlanMarkerReleaseDto[];
  blockEdges: Array<{ sourceActivityId: string; targetActivityId: string }>;
};

function isActivityCompleted(category: ActivityStatusCategory, completedAt: Date | null): boolean {
  return category === 'DONE' || completedAt != null;
}

function compareActivitiesForTree(
  a: { rank: string | null; key: string; createdAt: Date },
  b: { rank: string | null; key: string; createdAt: Date }
): number {
  if (a.rank && b.rank) {
    const c = a.rank.localeCompare(b.rank);
    if (c !== 0) return c;
  }
  const k = a.key.localeCompare(b.key);
  if (k !== 0) return k;
  return a.createdAt.getTime() - b.createdAt.getTime();
}

export type FlatRow = {
  id: string;
  key: string;
  summary: string;
  parentId: string | null;
  workspaceId?: string;
  activityTypeKey: string;
  activityTypeName: string;
  activityTypeIcon: string;
  activityTypeColor: string;
  statusCategory: ActivityStatusCategory;
  assigneeId: string | null;
  assigneeLabel: string;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
  rank: string | null;
  createdAt: Date;
};

/** All descendants (recursive), excluding the node whose `children` this is — used for Q3.7 parent roll-up. */
function aggregateDescendantCompletion(nodes: PlanActivityDto[]): { total: number; done: number } {
  let total = 0;
  let done = 0;
  for (const ch of nodes) {
    total += 1;
    if (isActivityCompleted(ch.statusCategory, ch.completedAt ? new Date(ch.completedAt) : null)) {
      done += 1;
    }
    const sub = aggregateDescendantCompletion(ch.children);
    total += sub.total;
    done += sub.done;
  }
  return { total, done };
}

function innerProgressPct(
  children: PlanActivityDto[],
  selfCategory: ActivityStatusCategory,
  selfCompletedAt: Date | null
): number {
  if (!children.length) {
    return isActivityCompleted(selfCategory, selfCompletedAt) ? 100 : 0;
  }
  const { total, done } = aggregateDescendantCompletion(children);
  if (total === 0) {
    return isActivityCompleted(selfCategory, selfCompletedAt) ? 100 : 0;
  }
  return Math.round((100 * done) / total);
}

export function buildPlanDtoTreeFromFlat(rows: FlatRow[]): PlanActivityDto[] {
  const childList = new Map<string | null, FlatRow[]>();
  for (const r of rows) {
    const pid = r.parentId;
    if (!childList.has(pid)) childList.set(pid, []);
    childList.get(pid)!.push(r);
  }
  for (const [, list] of childList) {
    list.sort(compareActivitiesForTree);
  }

  function build(pid: string | null): PlanActivityDto[] {
    const list = childList.get(pid) ?? [];
    return list.map((r) => {
      const children = build(r.id);
      const dto: PlanActivityDto = {
        id: r.id,
        key: r.key,
        summary: r.summary,
        parentId: r.parentId,
        activityTypeKey: r.activityTypeKey,
        activityTypeName: r.activityTypeName,
        activityTypeIcon: r.activityTypeIcon,
        activityTypeColor: r.activityTypeColor,
        statusCategory: r.statusCategory,
        assigneeId: r.assigneeId,
        assigneeLabel: r.assigneeLabel,
        startDate: r.startDate ? toYmdUtc(r.startDate) : null,
        dueDate: r.dueDate ? toYmdUtc(r.dueDate) : null,
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        innerProgressPct: 0,
        children,
      };
      dto.innerProgressPct = innerProgressPct(children, r.statusCategory, r.completedAt);
      return dto;
    });
  }

  return build(null);
}

/** Activities with both start and due — used for timeline span only (bars still require both dates in UI). */
function collectDatedActivities(nodes: PlanActivityDto[], out: PlanActivityDto[]) {
  for (const n of nodes) {
    if (n.startDate && n.dueDate) out.push(n);
    if (n.children.length) collectDatedActivities(n.children, out);
  }
}

/** Every activity in the plan tree (workspace scope) — used for header KPI counts. */
function flattenPlanActivities(nodes: PlanActivityDto[], out: PlanActivityDto[]) {
  for (const n of nodes) {
    out.push(n);
    if (n.children.length) flattenPlanActivities(n.children, out);
  }
}

function computeKpis(allActivities: PlanActivityDto[]) {
  const totalPlan = allActivities.length;
  let todo = 0;
  let inProgress = 0;
  let blocked = 0;
  let waiting = 0;
  let completed = 0;
  for (const a of allActivities) {
    if (isActivityCompleted(a.statusCategory, a.completedAt ? new Date(a.completedAt) : null)) {
      completed += 1;
      continue;
    }
    switch (a.statusCategory) {
      case 'TODO':
        todo += 1;
        break;
      case 'IN_PROGRESS':
        inProgress += 1;
        break;
      case 'BLOCKED':
        blocked += 1;
        break;
      case 'WAITING':
        waiting += 1;
        break;
      case 'DONE':
        completed += 1;
        break;
      default:
        inProgress += 1;
    }
  }
  const overallProgressPct =
    totalPlan === 0 ? 0 : Math.round((100 * completed) / totalPlan);
  return { totalPlan, todo, inProgress, blocked, waiting, completed, overallProgressPct };
}

type MilestoneRow = { targetDate: Date };
type ReleaseRow = { startDate: Date; releaseDate: Date };

function timelineBoundsFromPlanData(
  datedActivities: PlanActivityDto[],
  milestones: MilestoneRow[],
  releases: ReleaseRow[]
): { start: Date; end: Date } {
  const padMs = 1000 * 60 * 60 * 24 * 14;
  const times: number[] = [];
  for (const a of datedActivities) {
    if (a.startDate) times.push(parseYmdToUtcNoon(a.startDate).getTime());
    if (a.dueDate) times.push(parseYmdToUtcNoon(a.dueDate).getTime());
  }
  for (const m of milestones) times.push(m.targetDate.getTime());
  for (const r of releases) {
    times.push(r.startDate.getTime());
    times.push(r.releaseDate.getTime());
  }
  if (!times.length) {
    const now = new Date();
    return {
      start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1)),
      end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 7, 0)),
    };
  }
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const start = new Date(minT - padMs);
  const end = new Date(maxT + padMs);
  if (!(start.getTime() < end.getTime())) {
    const now = new Date();
    return {
      start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1)),
      end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 7, 0)),
    };
  }
  return { start, end };
}

export async function getPortfolioWorkspacePlanV1(
  portfolioId: string,
  userId: string,
  globalRole: string | undefined
): Promise<WorkspacePlanV1Dto> {
  const { loadPortfolioRollupFlatRows } = await import('./workspace-portfolio-rollup.service.js');
  const { rows: flat } = await loadPortfolioRollupFlatRows(portfolioId, userId, globalRole);

  const [milestones, releases] = await Promise.all([
    prisma.workspaceMilestone.findMany({
      where: { workspaceId: portfolioId },
      orderBy: { targetDate: 'asc' },
    }),
    prisma.workspaceRelease.findMany({
      where: { workspaceId: portfolioId },
      orderBy: { releaseDate: 'asc' },
      include: {
        driver: { select: { id: true, email: true, fullName: true } },
      },
    }),
  ]);

  const activities = buildPlanDtoTreeFromFlat(flat);
  const forKpis: PlanActivityDto[] = [];
  flattenPlanActivities(activities, forKpis);
  const kpis = computeKpis(forKpis);
  const datedForTimeline: PlanActivityDto[] = [];
  collectDatedActivities(activities, datedForTimeline);
  const { start, end } = timelineBoundsFromPlanData(datedForTimeline, milestones, releases);
  const { listBlockEdgesForWorkspace } = await import('../../relationships/entity-relationship.service.js');
  const blockEdges = await listBlockEdgesForWorkspace(portfolioId);

  return {
    version: 1,
    timelineStart: toYmdUtc(start),
    timelineEnd: toYmdUtc(end),
    kpis,
    activities,
    blockEdges,
    milestones: milestones.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      targetDate: toYmdUtc(m.targetDate),
      lineColor: m.lineColor,
    })),
    releases: releases.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      startDate: toYmdUtc(r.startDate),
      releaseDate: toYmdUtc(r.releaseDate),
      lineColor: r.lineColor,
      driver: r.driver
        ? { id: r.driver.id, email: r.driver.email, fullName: r.driver.fullName }
        : null,
    })),
  };
}

export async function getWorkspacePlanV1(
  workspaceId: string,
  userId?: string,
  globalRole?: string
): Promise<WorkspacePlanV1Dto> {
  if (userId) {
    const gate = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { type: true },
    });
    if (gate?.type === 'PORTFOLIO') {
      return getPortfolioWorkspacePlanV1(workspaceId, userId, globalRole);
    }
  }

  const [rawActivities, milestones, releases] = await Promise.all([
    prisma.activity.findMany({
      where: { workspaceId, archivedAt: null },
      select: {
        id: true,
        key: true,
        summary: true,
        parentId: true,
        assigneeId: true,
        startDate: true,
        dueDate: true,
        completedAt: true,
        rank: true,
        createdAt: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
        currentStatus: { select: { category: true } },
        assignee: { select: { fullName: true, email: true } },
      },
      orderBy: [{ key: 'asc' }],
    }),
    prisma.workspaceMilestone.findMany({
      where: { workspaceId },
      orderBy: { targetDate: 'asc' },
    }),
    prisma.workspaceRelease.findMany({
      where: { workspaceId },
      orderBy: { releaseDate: 'asc' },
      include: {
        driver: { select: { id: true, email: true, fullName: true } },
      },
    }),
  ]);

  const idSet = new Set(rawActivities.map((a) => a.id));
  const flat: FlatRow[] = rawActivities.map((a) => ({
    id: a.id,
    key: a.key,
    summary: a.summary,
    parentId: a.parentId && idSet.has(a.parentId) ? a.parentId : null,
    activityTypeKey: a.activityType.key,
    activityTypeName: a.activityType.name,
    activityTypeIcon: a.activityType.icon ?? 'Circle',
    activityTypeColor: a.activityType.color ?? '#667085',
    statusCategory: a.currentStatus.category,
    assigneeId: a.assigneeId,
    assigneeLabel: a.assignee?.fullName?.trim() || a.assignee?.email || 'Unassigned',
    startDate: a.startDate,
    dueDate: a.dueDate,
    completedAt: a.completedAt,
    rank: a.rank,
    createdAt: a.createdAt,
  }));

  const activities = buildPlanDtoTreeFromFlat(flat);
  const forKpis: PlanActivityDto[] = [];
  flattenPlanActivities(activities, forKpis);
  const kpis = computeKpis(forKpis);
  const datedForTimeline: PlanActivityDto[] = [];
  collectDatedActivities(activities, datedForTimeline);
  const { start, end } = timelineBoundsFromPlanData(datedForTimeline, milestones, releases);
  const { listBlockEdgesForWorkspace } = await import('../../relationships/entity-relationship.service.js');
  const blockEdges = await listBlockEdgesForWorkspace(workspaceId);

  return {
    version: 1,
    timelineStart: toYmdUtc(start),
    timelineEnd: toYmdUtc(end),
    kpis,
    activities,
    blockEdges,
    milestones: milestones.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      targetDate: toYmdUtc(m.targetDate),
      lineColor: m.lineColor,
    })),
    releases: releases.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      startDate: toYmdUtc(r.startDate),
      releaseDate: toYmdUtc(r.releaseDate),
      lineColor: r.lineColor,
      driver: r.driver
        ? { id: r.driver.id, email: r.driver.email, fullName: r.driver.fullName }
        : null,
    })),
  };
}