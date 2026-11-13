import { ActivityStatusCategory, SprintStatus, type Prisma, type Sprint } from '@prisma/client';
import {
  buildNextSprintName,
  defaultPlannedSprintDates,
} from './sprint-name.utils.js';
import prisma from '../../../platform/persistence/prisma.js';
import { getStoryPointsForActivities } from '../../activities/shared/story-points.service.js';
import {
  emitActivityAddedToSprint,
  emitActivityRemovedFromSprint,
  emitSprintCompleted,
  emitSprintStarted,
} from '../../notifications/sprint-notification-emitters.js';
import {
  SPRINT_ACTIVITY_LIST_SELECT,
  activityToSprintDto,
  type SprintActivityListRow,
} from './sprint-activity-select.js';
import {
  BACKLOG_DEFAULT_LIMIT,
  buildPaginatedListResult,
  parseAssigneeFilterIds,
  type PaginatedListResult,
  type SprintListPageQuery,
} from './sprint-list-pagination.js';
import { searchActivityIdsInWorkspace } from '../../search/services/activity-fts-engine.service.js';
import { enrichActivitiesWithCardFields } from './board-card-extra-fields.js';
import { resolveBoardDataSourceActivityWhere } from './board-data-source.js';

export class SprintServiceError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = 'SprintServiceError';
  }
}

function sprintToJson(s: Sprint) {
  return {
    id: s.id,
    boardId: s.boardId,
    name: s.name,
    goal: s.goal,
    status: s.status,
    startDate: s.startDate?.toISOString() ?? null,
    endDate: s.endDate?.toISOString() ?? null,
    startedAt: s.startedAt?.toISOString() ?? null,
    completedAt: s.completedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

async function loadBoardOrThrow(boardId: string) {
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

export async function loadSprintWithBoardOrThrow(sprintId: string) {
  const sprint = await prisma.sprint.findUnique({
    where: { id: sprintId },
    include: {
      board: {
        include: { workspace: { select: { id: true, lifecycleStatus: true } } },
      },
    },
  });
  if (!sprint || sprint.board.workspace.lifecycleStatus === 'ARCHIVED') {
    throw new SprintServiceError('Sprint not found', 'SPRINT_NOT_FOUND', 404);
  }
  if (sprint.board.type !== 'SCRUM') {
    throw new SprintServiceError('Board is not a SCRUM board', 'NOT_SCRUM_BOARD', 400);
  }
  return sprint;
}

async function reservedActivityIdsForBoard(boardId: string): Promise<Set<string>> {
  const rows = await prisma.sprintActivity.findMany({
    where: {
      removedAt: null,
      sprint: { boardId, status: { in: [SprintStatus.PLANNED, SprintStatus.ACTIVE] } },
    },
    select: { activityId: true },
  });
  return new Set(rows.map((r) => r.activityId));
}

/** Activities that must not appear in sprint backlog (open sprint membership + done in completed sprint). */
async function backlogExcludedActivityIdsForBoard(boardId: string): Promise<Set<string>> {
  const openSprintIds = await reservedActivityIdsForBoard(boardId);

  const doneInCompletedSprint = await prisma.sprintActivity.findMany({
    where: {
      removedAt: null,
      sprint: { boardId, status: SprintStatus.COMPLETED },
      OR: [
        { completedAt: { not: null } },
        { activity: { completedAt: { not: null } } },
        { activity: { currentStatus: { category: ActivityStatusCategory.DONE } } },
      ],
    },
    select: { activityId: true },
  });

  for (const row of doneInCompletedSprint) {
    openSprintIds.add(row.activityId);
  }
  return openSprintIds;
}

export async function getActivitySprintOnBoard(activityId: string, boardId: string) {
  await loadBoardOrThrow(boardId);
  const memberships = await prisma.sprintActivity.findMany({
    where: {
      activityId,
      removedAt: null,
      sprint: { boardId },
    },
    select: {
      sprint: {
        select: { id: true, name: true, status: true, goal: true },
      },
    },
  });
  if (memberships.length === 0) return null;
  const statusRank: Record<SprintStatus, number> = {
    [SprintStatus.ACTIVE]: 0,
    [SprintStatus.PLANNED]: 1,
    [SprintStatus.COMPLETED]: 2,
  };
  memberships.sort((a, b) => statusRank[a.sprint.status] - statusRank[b.sprint.status]);
  const membership = memberships[0];
  return {
    sprintId: membership.sprint.id,
    sprintName: membership.sprint.name,
    sprintStatus: membership.sprint.status,
    sprintGoal: membership.sprint.goal,
  };
}

async function assertActivitiesInWorkspace(workspaceId: string, activityIds: string[]) {
  if (activityIds.length === 0) return;
  const count = await prisma.activity.count({
    where: { id: { in: activityIds }, workspaceId },
  });
  if (count !== activityIds.length) {
    throw new SprintServiceError(
      'One or more activities are not in this workspace',
      'ACTIVITY_WORKSPACE_MISMATCH',
      400,
    );
  }
}

async function assertNotInOtherOpenSprint(
  boardId: string,
  activityIds: string[],
  exceptSprintId: string,
) {
  const conflict = await prisma.sprintActivity.findFirst({
    where: {
      activityId: { in: activityIds },
      removedAt: null,
      sprintId: { not: exceptSprintId },
      sprint: { boardId, status: { in: [SprintStatus.PLANNED, SprintStatus.ACTIVE] } },
    },
    select: { activityId: true },
  });
  if (conflict) {
    throw new SprintServiceError(
      'Activity is already in another planned or active sprint on this board',
      'ACTIVITY_ALREADY_IN_SPRINT',
      409,
    );
  }
}

async function enrichActivities(
  rows: SprintActivityListRow[],
  boardConfiguration?: unknown,
) {
  const points = await getStoryPointsForActivities(rows.map((r) => r.id));
  const dtos = rows.map((r) => activityToSprintDto(r, points.get(r.id) ?? 0));
  if (boardConfiguration === undefined) return dtos;
  return enrichActivitiesWithCardFields(dtos, boardConfiguration);
}

const BACKLOG_ORDER_BY = [
  { rank: 'asc' as const },
  { createdAt: 'desc' as const },
  { id: 'asc' as const },
];

const SPRINT_MEMBERSHIP_ORDER_BY = [{ addedAt: 'asc' as const }, { id: 'asc' as const }];

function buildActivityListFilterAnd(
  filters: Pick<SprintListPageQuery, 'search' | 'assigneeIds'>,
): Prisma.ActivityWhereInput[] {
  const and: Prisma.ActivityWhereInput[] = [];
  if (filters.search) {
    and.push({
      OR: [
        { summary: { contains: filters.search, mode: 'insensitive' } },
        { key: { contains: filters.search, mode: 'insensitive' } },
        { descriptionSearchExcerpt: { contains: filters.search, mode: 'insensitive' } },
      ],
    });
  }
  const { userIds, includeUnassigned } = parseAssigneeFilterIds(filters.assigneeIds);
  if (userIds.length > 0 || includeUnassigned) {
    const or: Prisma.ActivityWhereInput[] = [];
    if (userIds.length > 0) or.push({ assigneeId: { in: userIds } });
    if (includeUnassigned) or.push({ assigneeId: null });
    and.push({ OR: or });
  }
  return and;
}

export async function listBacklogActivitiesPage(
  boardId: string,
  query: SprintListPageQuery,
  viewer?: { viewerUserId: string; globalRole?: string },
): Promise<PaginatedListResult<Awaited<ReturnType<typeof enrichActivities>>[number]>> {
  const board = await loadBoardOrThrow(boardId);
  const reserved = await backlogExcludedActivityIdsForBoard(boardId);
  const reservedIds = Array.from(reserved);

  const andClauses: Prisma.ActivityWhereInput[] = [
    { workspaceId: board.workspaceId },
    { archivedAt: null },
    ...(reservedIds.length > 0 ? [{ id: { notIn: reservedIds } }] : []),
  ];

  if (viewer?.viewerUserId) {
    const dataSourceWhere = await resolveBoardDataSourceActivityWhere({
      workspaceId: board.workspaceId,
      configuration: board.configuration,
      viewerUserId: viewer.viewerUserId,
      globalRole: viewer.globalRole,
    });
    andClauses.push(dataSourceWhere);
  }

  if (query.search?.trim()) {
    const ftsIds = await searchActivityIdsInWorkspace({
      workspaceId: board.workspaceId,
      q: query.search.trim(),
      excludeIds: reservedIds,
    });
    andClauses.push(ftsIds.length > 0 ? { id: { in: ftsIds } } : { id: { in: [] } });
    const { userIds, includeUnassigned } = parseAssigneeFilterIds(query.assigneeIds);
    if (userIds.length > 0 || includeUnassigned) {
      const or: Prisma.ActivityWhereInput[] = [];
      if (userIds.length > 0) or.push({ assigneeId: { in: userIds } });
      if (includeUnassigned) or.push({ assigneeId: null });
      andClauses.push({ OR: or });
    }
  } else {
    andClauses.push(...buildActivityListFilterAnd(query));
  }

  const where: Prisma.ActivityWhereInput = { AND: andClauses };

  const [total, rows] = await prisma.$transaction([
    prisma.activity.count({ where }),
    prisma.activity.findMany({
      where,
      select: SPRINT_ACTIVITY_LIST_SELECT,
      orderBy: BACKLOG_ORDER_BY,
      skip: query.offset,
      take: query.limit,
    }),
  ]);

  const items = await enrichActivities(rows as SprintActivityListRow[], board.configuration);
  return buildPaginatedListResult(items, total, query.limit, query.offset);
}

/** @deprecated Prefer `listBacklogActivitiesPage`. Kept for callers without pagination. */
export async function listBacklogActivities(boardId: string) {
  const page = await listBacklogActivitiesPage(boardId, {
    limit: BACKLOG_DEFAULT_LIMIT,
    offset: 0,
    search: '',
    assigneeIds: [],
  });
  return page.items;
}

export async function listSprintsForBoard(boardId: string) {
  await loadBoardOrThrow(boardId);
  const sprints = await prisma.sprint.findMany({
    where: { boardId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
  });
  return sprints.map(sprintToJson);
}

export async function createPlannedSprint(
  boardId: string,
  input: { name: string; goal?: string | null; startDate?: string | null; endDate?: string | null },
  createdById?: string,
) {
  await loadBoardOrThrow(boardId);
  if (!input.name?.trim()) {
    throw new SprintServiceError('Sprint name is required', 'VALIDATION_ERROR', 400);
  }
  const sprint = await prisma.sprint.create({
    data: {
      boardId,
      name: input.name.trim(),
      goal: input.goal?.trim() || null,
      status: SprintStatus.PLANNED,
      startDate: input.startDate ? new Date(input.startDate) : null,
      endDate: input.endDate ? new Date(input.endDate) : null,
      createdById: createdById ?? null,
    },
  });
  return sprintToJson(sprint);
}

/** Delete a PLANNED sprint only (activities return to backlog). NG-760 */
export async function deletePlannedSprint(sprintId: string) {
  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (sprint.status !== SprintStatus.PLANNED) {
    throw new SprintServiceError(
      'Only planned sprints can be deleted',
      'SPRINT_NOT_PLANNED',
      400,
    );
  }
  await prisma.sprint.delete({ where: { id: sprintId } });
  return { id: sprintId, deleted: true as const };
}

export async function updateSprint(
  sprintId: string,
  patch: {
    name?: string;
    goal?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  },
) {
  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (sprint.status === SprintStatus.COMPLETED) {
    throw new SprintServiceError('Cannot update a completed sprint', 'SPRINT_COMPLETED', 400);
  }
  const data: Prisma.SprintUpdateInput = {};
  if (patch.name !== undefined) {
    if (!patch.name.trim()) {
      throw new SprintServiceError('Sprint name is required', 'VALIDATION_ERROR', 400);
    }
    data.name = patch.name.trim();
  }
  if (patch.goal !== undefined) data.goal = patch.goal?.trim() || null;
  if (patch.startDate !== undefined) data.startDate = patch.startDate ? new Date(patch.startDate) : null;
  if (patch.endDate !== undefined) data.endDate = patch.endDate ? new Date(patch.endDate) : null;

  const updated = await prisma.sprint.update({ where: { id: sprintId }, data });
  return sprintToJson(updated);
}

export async function startSprint(
  sprintId: string,
  input?: { startDate?: string | null; endDate?: string | null },
  actorUserId?: string,
) {
  return prisma.$transaction(async (tx) => {
    const sprint = await tx.sprint.findUnique({
      where: { id: sprintId },
      include: { board: { select: { id: true, workspaceId: true, type: true } } },
    });
    if (!sprint) {
      throw new SprintServiceError('Sprint not found', 'SPRINT_NOT_FOUND', 404);
    }
    if (sprint.board.type !== 'SCRUM') {
      throw new SprintServiceError('Board is not a SCRUM board', 'NOT_SCRUM_BOARD', 400);
    }
    if (sprint.status !== SprintStatus.PLANNED) {
      throw new SprintServiceError('Only planned sprints can be started', 'SPRINT_NOT_PLANNED', 400);
    }

    const otherActive = await tx.sprint.findFirst({
      where: { boardId: sprint.boardId, status: SprintStatus.ACTIVE, id: { not: sprintId } },
    });
    if (otherActive) {
      throw new SprintServiceError(
        'Another sprint is already active on this board',
        'ACTIVE_SPRINT_EXISTS',
        409,
      );
    }

    const members = await tx.sprintActivity.findMany({
      where: { sprintId, removedAt: null },
      select: { id: true, activityId: true },
    });
    const points = await getStoryPointsForActivities(members.map((m) => m.activityId));

    for (const member of members) {
      await tx.sprintActivity.update({
        where: { id: member.id },
        data: {
          committedAtStart: true,
          addedAfterStart: false,
          storyPointsSnapshot: points.get(member.activityId) ?? 0,
        },
      });
    }

    const now = new Date();
    const updated = await tx.sprint.update({
      where: { id: sprintId },
      data: {
        status: SprintStatus.ACTIVE,
        startedAt: now,
        startDate: input?.startDate ? new Date(input.startDate) : sprint.startDate ?? now,
        endDate: input?.endDate ? new Date(input.endDate) : sprint.endDate,
      },
    });
    if (actorUserId) {
      await emitSprintStarted(tx, {
        sprintId: updated.id,
        boardId: sprint.boardId,
        workspaceId: sprint.board.workspaceId,
        sprintName: updated.name,
        actorUserId,
      });
    }
    return sprintToJson(updated);
  });
}

function isActivityDoneForMetrics(activity: {
  completedAt: Date | null;
  currentStatus: { category: string };
}): boolean {
  return activity.currentStatus.category === 'DONE' || activity.completedAt != null;
}

async function listSprintActivityDtos(
  sprintId: string,
  options: {
    includeRemovedMemberships: boolean;
    /** When set, hide members outside board dataSource (membership rows unchanged). */
    viewer?: { viewerUserId: string; globalRole?: string };
  },
) {
  const sprint = await loadSprintWithBoardOrThrow(sprintId);

  const activityAnd: Prisma.ActivityWhereInput[] = [];
  if (options.viewer?.viewerUserId) {
    activityAnd.push(
      await resolveBoardDataSourceActivityWhere({
        workspaceId: sprint.board.workspaceId,
        configuration: sprint.board.configuration,
        viewerUserId: options.viewer.viewerUserId,
        globalRole: options.viewer.globalRole,
      }),
    );
  }

  const memberships = await prisma.sprintActivity.findMany({
    where: {
      ...(options.includeRemovedMemberships && sprint.status === SprintStatus.COMPLETED
        ? { sprintId }
        : { sprintId, removedAt: null }),
      ...(activityAnd.length > 0 ? { activity: { AND: activityAnd } } : {}),
    },
    orderBy: { addedAt: 'asc' },
    include: {
      activity: { select: SPRINT_ACTIVITY_LIST_SELECT },
    },
  });

  const points = await getStoryPointsForActivities(memberships.map((m) => m.activityId));

  const base = memberships.map((m) => {
    const row = m.activity as SprintActivityListRow;
    const livePoints = points.get(row.id) ?? 0;
    const dto = activityToSprintDto(row, livePoints, {
      committedAtStart: m.committedAtStart,
      addedAfterStart: m.addedAfterStart,
      storyPointsSnapshot: m.storyPointsSnapshot,
    });
    const doneInSprint = isActivityDoneForMetrics(m.activity) || m.completedAt != null;
    const completedAt =
      m.completedAt?.toISOString() ?? dto.completedAt ?? null;
    return { ...dto, doneInSprint, completedAt };
  });

  // Historical metrics keep full membership visibility; skip card-field enrich when includeRemoved.
  if (options.includeRemovedMemberships) return base;
  return enrichActivitiesWithCardFields(base, sprint.board.configuration);
}

export async function listSprintActivities(
  sprintId: string,
  viewer?: { viewerUserId: string; globalRole?: string },
) {
  return listSprintActivityDtos(sprintId, { includeRemovedMemberships: false, viewer });
}

export async function listSprintActivitiesPage(
  sprintId: string,
  query: SprintListPageQuery,
  viewer?: { viewerUserId: string; globalRole?: string },
): Promise<PaginatedListResult<Awaited<ReturnType<typeof enrichActivities>>[number]>> {
  const activityFilters = [...buildActivityListFilterAnd(query)];
  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (viewer?.viewerUserId) {
    activityFilters.push(
      await resolveBoardDataSourceActivityWhere({
        workspaceId: sprint.board.workspaceId,
        configuration: sprint.board.configuration,
        viewerUserId: viewer.viewerUserId,
        globalRole: viewer.globalRole,
      }),
    );
  }
  const membershipWhere: Prisma.SprintActivityWhereInput = {
    sprintId,
    removedAt: null,
    ...(activityFilters.length > 0 ? { activity: { AND: activityFilters } } : {}),
  };

  const [total, memberships] = await prisma.$transaction([
    prisma.sprintActivity.count({ where: membershipWhere }),
    prisma.sprintActivity.findMany({
      where: membershipWhere,
      orderBy: SPRINT_MEMBERSHIP_ORDER_BY,
      skip: query.offset,
      take: query.limit,
      include: {
        activity: { select: SPRINT_ACTIVITY_LIST_SELECT },
      },
    }),
  ]);

  const points = await getStoryPointsForActivities(memberships.map((m) => m.activityId));
  const dtos = memberships.map((m) => {
    const row = m.activity as SprintActivityListRow;
    const livePoints = points.get(row.id) ?? 0;
    return activityToSprintDto(row, livePoints, {
      committedAtStart: m.committedAtStart,
      addedAfterStart: m.addedAfterStart,
      storyPointsSnapshot: m.storyPointsSnapshot,
    });
  });
  const items = await enrichActivitiesWithCardFields(dtos, sprint.board.configuration);

  return buildPaginatedListResult(items, total, query.limit, query.offset);
}

/** Metrics expand: full sprint scope for COMPLETED (includes rolled-out rows). */
export async function listSprintActivitiesHistorical(sprintId: string) {
  return listSprintActivityDtos(sprintId, { includeRemovedMemberships: true });
}

export async function addActivitiesToSprint(
  sprintId: string,
  activityIds: string[],
  actorUserId?: string,
) {
  const uniqueIds = [...new Set(activityIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    throw new SprintServiceError('activityIds is required', 'VALIDATION_ERROR', 400);
  }

  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (sprint.status === SprintStatus.COMPLETED) {
    throw new SprintServiceError('Cannot add activities to a completed sprint', 'SPRINT_COMPLETED', 400);
  }

  await assertActivitiesInWorkspace(sprint.board.workspaceId, uniqueIds);
  await assertNotInOtherOpenSprint(sprint.boardId, uniqueIds, sprintId);

  const isActive = sprint.status === SprintStatus.ACTIVE;
  const points = isActive ? await getStoryPointsForActivities(uniqueIds) : new Map<string, number>();

  const activityKeys = await prisma.activity.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, key: true },
  });
  const keyById = new Map(activityKeys.map((a) => [a.id, a.key]));

  await prisma.$transaction(async (tx) => {
    for (const activityId of uniqueIds) {
      const existing = await tx.sprintActivity.findUnique({
        where: { sprintId_activityId: { sprintId, activityId } },
      });

      if (existing && existing.removedAt === null) {
        continue;
      }

      let added = false;
      if (existing?.removedAt) {
        await tx.sprintActivity.update({
          where: { id: existing.id },
          data: {
            removedAt: null,
            addedAt: new Date(),
            committedAtStart: false,
            addedAfterStart: isActive,
            storyPointsSnapshot: isActive ? (points.get(activityId) ?? 0) : null,
            completedAt: null,
          },
        });
        added = true;
      } else {
        await tx.sprintActivity.create({
          data: {
            sprintId,
            activityId,
            committedAtStart: false,
            addedAfterStart: isActive,
            storyPointsSnapshot: isActive ? (points.get(activityId) ?? 0) : null,
          },
        });
        added = true;
      }

      if (added && actorUserId) {
        await emitActivityAddedToSprint(tx, {
          sprintId: sprint.id,
          boardId: sprint.boardId,
          workspaceId: sprint.board.workspaceId,
          sprintName: sprint.name,
          actorUserId,
          activityId,
          activityKey: keyById.get(activityId) ?? activityId,
        });
      }
    }
  });

  return listSprintActivities(sprintId);
}

export async function removeActivityFromSprint(
  sprintId: string,
  activityId: string,
  actorUserId?: string,
) {
  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (sprint.status === SprintStatus.COMPLETED) {
    throw new SprintServiceError('Cannot remove from a completed sprint', 'SPRINT_COMPLETED', 400);
  }

  const row = await prisma.sprintActivity.findUnique({
    where: { sprintId_activityId: { sprintId, activityId } },
  });
  if (!row || row.removedAt) {
    throw new SprintServiceError('Activity is not in this sprint', 'MEMBERSHIP_NOT_FOUND', 404);
  }

  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { key: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.sprintActivity.update({
      where: { id: row.id },
      data: { removedAt: new Date() },
    });
    if (actorUserId) {
      await emitActivityRemovedFromSprint(tx, {
        sprintId: sprint.id,
        boardId: sprint.boardId,
        workspaceId: sprint.board.workspaceId,
        sprintName: sprint.name,
        actorUserId,
        activityId,
        activityKey: activity?.key ?? activityId,
      });
    }
  });
}

export async function removeActivitiesBulk(
  sprintId: string,
  activityIds: string[],
  actorUserId?: string,
) {
  const uniqueIds = [...new Set(activityIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    throw new SprintServiceError('activityIds is required', 'VALIDATION_ERROR', 400);
  }

  const sprint = await loadSprintWithBoardOrThrow(sprintId);
  if (sprint.status === SprintStatus.COMPLETED) {
    throw new SprintServiceError('Cannot remove from a completed sprint', 'SPRINT_COMPLETED', 400);
  }

  const activityKeys = await prisma.activity.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, key: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.sprintActivity.updateMany({
      where: {
        sprintId,
        activityId: { in: uniqueIds },
        removedAt: null,
      },
      data: { removedAt: new Date() },
    });
    if (actorUserId) {
      for (const a of activityKeys) {
        await emitActivityRemovedFromSprint(tx, {
          sprintId: sprint.id,
          boardId: sprint.boardId,
          workspaceId: sprint.board.workspaceId,
          sprintName: sprint.name,
          actorUserId,
          activityId: a.id,
          activityKey: a.key,
        });
      }
    }
  });
}

export function getBoardWorkspaceIdFromSprint(sprint: { board: { workspaceId: string } }) {
  return sprint.board.workspaceId;
}

export type RolloverTarget = 'BACKLOG' | 'NEXT_SPRINT';

function isActivityDone(activity: {
  completedAt: Date | null;
  currentStatus: { category: ActivityStatusCategory };
}): boolean {
  return activity.currentStatus.category === ActivityStatusCategory.DONE || activity.completedAt != null;
}

async function ensurePlannedSprintAfterClose(
  tx: Prisma.TransactionClient,
  boardId: string,
  boardName: string,
  closingSprintName: string,
): Promise<void> {
  const existing = await tx.sprint.findFirst({
    where: { boardId, status: SprintStatus.PLANNED },
  });
  if (existing) return;

  const all = await tx.sprint.findMany({ where: { boardId }, select: { name: true } });
  const { startDate, endDate } = defaultPlannedSprintDates();
  const name = buildNextSprintName(
    boardName,
    all.map((s) => s.name),
    closingSprintName,
  );

  await tx.sprint.create({
    data: {
      boardId,
      name,
      status: SprintStatus.PLANNED,
      startDate,
      endDate,
    },
  });
}

async function resolveOrCreateTargetPlannedSprint(
  tx: Prisma.TransactionClient,
  boardId: string,
  boardName: string,
  closingSprintName: string,
): Promise<string> {
  const existing = await tx.sprint.findFirst({
    where: { boardId, status: SprintStatus.PLANNED },
  });
  if (existing) return existing.id;

  const all = await tx.sprint.findMany({ where: { boardId }, select: { name: true } });
  const { startDate, endDate } = defaultPlannedSprintDates();
  const name = buildNextSprintName(
    boardName,
    all.map((s) => s.name),
    closingSprintName,
  );
  const created = await tx.sprint.create({
    data: {
      boardId,
      name,
      status: SprintStatus.PLANNED,
      startDate,
      endDate,
    },
  });
  return created.id;
}

async function addActivityToSprintTx(
  tx: Prisma.TransactionClient,
  sprintId: string,
  activityId: string,
  isActive: boolean,
  storyPoints: number,
) {
  const existing = await tx.sprintActivity.findUnique({
    where: { sprintId_activityId: { sprintId, activityId } },
  });

  if (existing && existing.removedAt === null) return;

  if (existing?.removedAt) {
    await tx.sprintActivity.update({
      where: { id: existing.id },
      data: {
        removedAt: null,
        addedAt: new Date(),
        committedAtStart: false,
        addedAfterStart: isActive,
        storyPointsSnapshot: isActive ? storyPoints : null,
        completedAt: null,
      },
    });
    return;
  }

  await tx.sprintActivity.create({
    data: {
      sprintId,
      activityId,
      committedAtStart: false,
      addedAfterStart: isActive,
      storyPointsSnapshot: isActive ? storyPoints : null,
    },
  });
}

export async function completeSprint(sprintId: string, rolloverTarget: RolloverTarget, actorUserId?: string) {
  return prisma.$transaction(async (tx) => {
    const sprint = await tx.sprint.findUnique({
      where: { id: sprintId },
      include: {
        board: { select: { id: true, name: true, workspaceId: true, type: true } },
      },
    });
    if (!sprint) {
      throw new SprintServiceError('Sprint not found', 'SPRINT_NOT_FOUND', 404);
    }
    if (sprint.board.type !== 'SCRUM') {
      throw new SprintServiceError('Board is not a SCRUM board', 'NOT_SCRUM_BOARD', 400);
    }
    if (sprint.status !== SprintStatus.ACTIVE) {
      throw new SprintServiceError('Only active sprints can be completed', 'SPRINT_NOT_ACTIVE', 400);
    }

    const memberships = await tx.sprintActivity.findMany({
      where: { sprintId, removedAt: null },
      include: {
        activity: {
          select: {
            id: true,
            completedAt: true,
            currentStatus: { select: { category: true } },
          },
        },
      },
    });

    const now = new Date();
    const incomplete: typeof memberships = [];

    for (const m of memberships) {
      if (isActivityDone(m.activity)) {
        await tx.sprintActivity.update({
          where: { id: m.id },
          data: { completedAt: now },
        });
      } else {
        incomplete.push(m);
      }
    }

    let targetPlannedId: string | null = null;
    if (rolloverTarget === 'NEXT_SPRINT' && incomplete.length > 0) {
      targetPlannedId = await resolveOrCreateTargetPlannedSprint(
        tx,
        sprint.boardId,
        sprint.board.name,
        sprint.name,
      );
      const points = await getStoryPointsForActivities(incomplete.map((m) => m.activityId));
      for (const m of incomplete) {
        await tx.sprintActivity.update({
          where: { id: m.id },
          data: { removedAt: now },
        });
        await addActivityToSprintTx(
          tx,
          targetPlannedId,
          m.activityId,
          false,
          points.get(m.activityId) ?? 0,
        );
      }
    } else if (rolloverTarget === 'BACKLOG') {
      for (const m of incomplete) {
        await tx.sprintActivity.update({
          where: { id: m.id },
          data: { removedAt: now },
        });
      }
    }

    const updated = await tx.sprint.update({
      where: { id: sprintId },
      data: {
        status: SprintStatus.COMPLETED,
        completedAt: now,
      },
    });

    await ensurePlannedSprintAfterClose(tx, sprint.boardId, sprint.board.name, sprint.name);

    if (actorUserId) {
      await emitSprintCompleted(tx, {
        sprintId: updated.id,
        boardId: sprint.boardId,
        workspaceId: sprint.board.workspaceId,
        sprintName: updated.name,
        actorUserId,
      });
    }

    return {
      sprint: sprintToJson(updated),
      rolloverTarget,
      targetPlannedSprintId: targetPlannedId,
    };
  });
}

export async function completeSprintWithReview(
  sprintId: string,
  rolloverTarget: RolloverTarget,
  actorUserId?: string,
) {
  return completeSprint(sprintId, rolloverTarget, actorUserId);
}
