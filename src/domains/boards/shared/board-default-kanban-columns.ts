import prisma from '../../../platform/persistence/prisma.js';
import {
  defaultKanbanConfigurationForNewBoard,
  mergeKanbanBoardConfiguration,
} from './kanban-board-configuration.js';

export async function getWorkspaceStatuses(workspaceId: string): Promise<string[]> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    include: {
      activityFlowSchema: {
        include: {
          assignments: {
            include: {
              flow: true,
            },
          },
        },
      },
    },
  });

  if (!workspace || !workspace.activityFlowSchema) {
    return [];
  }

  const statusIds = new Set<string>();
  for (const assignment of workspace.activityFlowSchema.assignments) {
    if (assignment.flow.latestPublishedVersionId) {
      const flowVersion = await prisma.activityFlowVersion.findUnique({
        where: { id: assignment.flow.latestPublishedVersionId },
        include: {
          nodes: {
            include: {
              status: true,
            },
          },
        },
      });

      if (flowVersion) {
        for (const node of flowVersion.nodes) {
          if (node.statusId) {
            statusIds.add(node.statusId);
          }
        }
      }
    }
  }

  return Array.from(statusIds);
}

export async function createColumnWithMappings(
  boardId: string,
  args: {
    name: string;
    orderIndex: number;
    statusIds: string[];
    color?: string | null;
    wipLimit?: number | null;
    maxLimit?: number | null;
  }
): Promise<void> {
  await prisma.boardColumn.create({
    data: {
      boardId,
      name: args.name,
      orderIndex: args.orderIndex,
      color: args.color ?? null,
      wipLimit: args.wipLimit ?? null,
      maxLimit: args.maxLimit ?? null,
      ...(args.statusIds.length > 0
        ? {
            statusMappings: {
              create: args.statusIds.map((statusId, orderIndex) => ({
                boardId,
                statusId,
                orderIndex,
              })),
            },
          }
        : {}),
    },
  });
}

export async function createDefaultKanbanColumns(boardId: string, workspaceId: string): Promise<void> {
  const statusIds = await getWorkspaceStatuses(workspaceId);

  if (statusIds.length === 0) {
    return;
  }

  const statuses = await prisma.activityStatus.findMany({
    where: { id: { in: statusIds } },
  });

  const todoStatus = statuses.find((s) => s.key === 'TODO');
  const blueStatuses = statuses.filter((s) => s.category === 'IN_PROGRESS').map((s) => s.id);
  const grayStatuses = statuses.filter((s) => s.category === 'TODO' && s.key !== 'TODO').map((s) => s.id);
  const greenStatuses = statuses.filter((s) => s.category === 'DONE').map((s) => s.id);

  let order = 0;
  if (todoStatus) {
    await createColumnWithMappings(boardId, {
      name: 'To Do',
      orderIndex: order++,
      statusIds: [todoStatus.id],
    });
  }

  if (blueStatuses.length > 0) {
    await createColumnWithMappings(boardId, {
      name: 'In Progress',
      orderIndex: order++,
      statusIds: blueStatuses,
    });
  }

  if (grayStatuses.length > 0) {
    await createColumnWithMappings(boardId, {
      name: 'On Hold',
      orderIndex: order++,
      statusIds: grayStatuses,
    });
  }

  if (greenStatuses.length > 0) {
    await createColumnWithMappings(boardId, {
      name: 'Done',
      color: '#D5E8D4',
      orderIndex: order++,
      statusIds: greenStatuses,
    });
  }
}

/** NG-099 Ph2 — Onboarding Desk Kanban: one column per lifecycle status + hex colors (reference board layout). */
const ONBOARDING_DESK_KANBAN_PRESET: ReadonlyArray<{
  name: string;
  statusKey: string;
  color: string;
}> = [
  { name: 'Open', statusKey: 'OPEN', color: '#64748b' },
  { name: 'In Progress', statusKey: 'IN_PROGRESS', color: '#3b82f6' },
  { name: 'Blocked', statusKey: 'BLOCKED', color: '#ef4444' },
  { name: 'Waiting', statusKey: 'WAITING', color: '#a855f7' },
  { name: 'Done', statusKey: 'DONE', color: '#22c55e' },
];

export async function createOnboardingDeskKanbanColumns(boardId: string): Promise<void> {
  const keys = ONBOARDING_DESK_KANBAN_PRESET.map((c) => c.statusKey);
  const statuses = await prisma.activityStatus.findMany({
    where: { key: { in: [...keys] } },
  });
  const byKey = new Map(statuses.map((s) => [s.key, s]));
  let order = 0;
  for (const col of ONBOARDING_DESK_KANBAN_PRESET) {
    const st = byKey.get(col.statusKey);
    if (!st) continue;
    await createColumnWithMappings(boardId, {
      name: col.name,
      orderIndex: order++,
      statusIds: [st.id],
      color: col.color,
    });
  }
}

/**
 * NG-084 Phase 6 / Q2.2 C: if workflow-aware columns could not be created (no statuses yet),
 * persist three empty columns via join model (no status mappings) so the board is never zero-column.
 */
export async function ensurePlaceholderKanbanColumnsIfEmpty(boardId: string): Promise<void> {
  const n = await prisma.boardColumn.count({ where: { boardId } });
  if (n > 0) return;
  let order = 0;
  await createColumnWithMappings(boardId, { name: 'To Do', orderIndex: order++, statusIds: [] });
  await createColumnWithMappings(boardId, { name: 'In Progress', orderIndex: order++, statusIds: [] });
  await createColumnWithMappings(boardId, {
    name: 'Done',
    orderIndex: order++,
    statusIds: [],
    color: '#D5E8D4',
  });
}

/** Default `<SPACEKEY> Kanban` on new workspace (idempotent by board name). */
export async function seedDefaultSpaceKanbanBoard(
  workspaceId: string,
  spaceKey: string,
  /** NG-088 — metadata default = creator user when known */
  boardOwnerUserId?: string | null
): Promise<void> {
  const name = `${spaceKey} Kanban`;
  const existing = await prisma.board.findFirst({
    where: { workspaceId, name, archived: false },
    select: { id: true },
  });
  if (existing) return;

  const board = await prisma.board.create({
    data: {
      name,
      type: 'KANBAN',
      workspaceId,
      configuration: defaultKanbanConfigurationForNewBoard(false),
      archived: false,
      ...(boardOwnerUserId ? { ownerUserId: boardOwnerUserId } : {}),
    },
  });

  await createDefaultKanbanColumns(board.id, workspaceId);
  await ensurePlaceholderKanbanColumnsIfEmpty(board.id);
}

/** Same as {@link seedDefaultSpaceKanbanBoard} but uses the Onboarding Desk column + color preset. */
export async function seedOnboardingDeskSpaceKanbanBoard(
  workspaceId: string,
  spaceKey: string,
  boardOwnerUserId?: string | null
): Promise<void> {
  const name = `${spaceKey} Kanban`;
  const existing = await prisma.board.findFirst({
    where: { workspaceId, name, archived: false },
    select: { id: true, configuration: true },
  });
  if (existing) {
    await prisma.board.update({
      where: { id: existing.id },
      data: {
        configuration: mergeKanbanBoardConfiguration(existing.configuration, {
          defaultAssigneeFilterCurrentUser: true,
        }),
      },
    });
    return;
  }

  const board = await prisma.board.create({
    data: {
      name,
      type: 'KANBAN',
      workspaceId,
      configuration: defaultKanbanConfigurationForNewBoard(true),
      archived: false,
      ...(boardOwnerUserId ? { ownerUserId: boardOwnerUserId } : {}),
    },
  });

  await createOnboardingDeskKanbanColumns(board.id);
  await ensurePlaceholderKanbanColumnsIfEmpty(board.id);
}
