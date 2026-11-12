import { SprintStatus } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  addActivitiesToSprint,
  removeActivityFromSprint,
  SprintServiceError,
} from '../../boards/shared/sprints.service.js';

export type SprintFieldMembership = {
  sprintId: string;
  sprintName: string;
  sprintStatus: SprintStatus;
  boardId: string;
  boardName: string;
  locked: boolean;
};

export type SprintFieldAddable = {
  sprintId: string;
  sprintName: string;
  sprintStatus: SprintStatus;
  boardId: string;
  boardName: string;
};

export type ActivitySprintFieldValue = {
  hasScrumBoard: boolean;
  memberships: SprintFieldMembership[];
  addableSprints: SprintFieldAddable[];
};

async function listWorkspaceOpenSprints(workspaceId: string) {
  const scrumBoards = await prisma.board.findMany({
    where: { workspaceId, type: 'SCRUM' },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  if (scrumBoards.length === 0) {
    return {
      hasScrumBoard: false as const,
      boardNameById: new Map<string, string>(),
      openSprints: [] as Array<{ id: string; name: string; status: SprintStatus; boardId: string }>,
    };
  }
  const boardIds = scrumBoards.map((b) => b.id);
  const boardNameById = new Map(scrumBoards.map((b) => [b.id, b.name]));
  const openSprints = await prisma.sprint.findMany({
    where: {
      boardId: { in: boardIds },
      status: { in: [SprintStatus.PLANNED, SprintStatus.ACTIVE] },
    },
    select: { id: true, name: true, status: true, boardId: true },
    orderBy: [{ board: { name: 'asc' } }, { name: 'asc' }],
  });
  return { hasScrumBoard: true as const, boardNameById, openSprints };
}

/** Workspace-scoped sprint picker context for Create Activity (no memberships). NG-760 */
export async function getWorkspaceSprintFieldContext(workspaceId: string): Promise<ActivitySprintFieldValue> {
  const { hasScrumBoard, boardNameById, openSprints } = await listWorkspaceOpenSprints(workspaceId);
  if (!hasScrumBoard) {
    return { hasScrumBoard: false, memberships: [], addableSprints: [] };
  }
  return {
    hasScrumBoard: true,
    memberships: [],
    addableSprints: openSprints.map((s) => ({
      sprintId: s.id,
      sprintName: s.name,
      sprintStatus: s.status,
      boardId: s.boardId,
      boardName: boardNameById.get(s.boardId) ?? '',
    })),
  };
}

export async function getActivitySprintFieldContext(activityId: string): Promise<ActivitySprintFieldValue> {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true },
  });
  if (!activity) {
    throw new SprintServiceError('Activity not found', 'ACTIVITY_NOT_FOUND', 404);
  }

  const { hasScrumBoard, boardNameById, openSprints } = await listWorkspaceOpenSprints(activity.workspaceId);
  if (!hasScrumBoard) {
    return { hasScrumBoard: false, memberships: [], addableSprints: [] };
  }

  const boardIds = [...boardNameById.keys()];
  const memberships = await prisma.sprintActivity.findMany({
    where: {
      activityId,
      removedAt: null,
      sprint: { boardId: { in: boardIds } },
    },
    include: {
      sprint: { select: { id: true, name: true, status: true, boardId: true } },
    },
    orderBy: [{ sprint: { board: { name: 'asc' } } }, { sprint: { name: 'asc' } }],
  });

  const memberSprintIds = new Set(memberships.map((m) => m.sprintId));

  return {
    hasScrumBoard: true,
    memberships: memberships.map((m) => ({
      sprintId: m.sprint.id,
      sprintName: m.sprint.name,
      sprintStatus: m.sprint.status,
      boardId: m.sprint.boardId,
      boardName: boardNameById.get(m.sprint.boardId) ?? '',
      locked: m.sprint.status === SprintStatus.COMPLETED,
    })),
    addableSprints: openSprints
      .filter((s) => !memberSprintIds.has(s.id))
      .map((s) => ({
        sprintId: s.id,
        sprintName: s.name,
        sprintStatus: s.status,
        boardId: s.boardId,
        boardName: boardNameById.get(s.boardId) ?? '',
      })),
  };
}

export async function syncActivitySprintMemberships(
  activityId: string,
  payload: { addSprintIds?: string[]; removeSprintIds?: string[] },
  actorUserId: string,
): Promise<ActivitySprintFieldValue> {
  const addIds = [...new Set((payload.addSprintIds ?? []).filter(Boolean))];
  const removeIds = [...new Set((payload.removeSprintIds ?? []).filter(Boolean))];

  const ctxBefore = await getActivitySprintFieldContext(activityId);
  const lockedIds = new Set(ctxBefore.memberships.filter((m) => m.locked).map((m) => m.sprintId));

  for (const sprintId of removeIds) {
    if (lockedIds.has(sprintId)) {
      throw new SprintServiceError(
        'Cannot remove activity from a completed sprint',
        'SPRINT_MEMBERSHIP_LOCKED',
        400,
      );
    }
    await removeActivityFromSprint(sprintId, activityId, actorUserId);
  }

  for (const sprintId of addIds) {
    await addActivitiesToSprint(sprintId, [activityId], actorUserId);
  }

  return getActivitySprintFieldContext(activityId);
}
