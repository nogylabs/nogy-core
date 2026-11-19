import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  collectReporterAssigneeIds,
  enrichActivityListRows,
  loadAvatarMetaByUserIds,
} from '../../identity/user-avatar-enrichment.service.js';
import { enrichActivitiesWithCardFields } from './board-card-extra-fields.js';
import { BoardDataSourceError, resolveBoardDataSourceActivityWhere } from './board-data-source.js';
import { SPRINT_ACTIVITY_LIST_SELECT, withActiveSessionStartedAt } from './sprint-activity-select.js';

const BOARD_ACTIVITIES_DEFAULT_LIMIT = 1000;
const BOARD_ACTIVITIES_MAX_LIMIT = 5000;

export class BoardActivitiesError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'BoardActivitiesError';
  }
}

/**
 * Server-filtered flat activity list for a board (NG-739).
 * Applies configuration.dataSource before pagination.
 */
export async function listBoardActivitiesPage(args: {
  boardId: string;
  viewerUserId: string;
  globalRole?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: unknown[]; activities: unknown[]; total: number; limit: number; offset: number }> {
  const board = await prisma.board.findUnique({
    where: { id: args.boardId },
    select: {
      id: true,
      workspaceId: true,
      configuration: true,
      archived: true,
      workspace: { select: { lifecycleStatus: true } },
    },
  });
  if (!board || board.archived || board.workspace.lifecycleStatus === 'ARCHIVED') {
    throw new BoardActivitiesError('Board not found', 'BOARD_NOT_FOUND', 404);
  }

  let dataSourceWhere: Prisma.ActivityWhereInput;
  try {
    dataSourceWhere = await resolveBoardDataSourceActivityWhere({
      workspaceId: board.workspaceId,
      configuration: board.configuration,
      viewerUserId: args.viewerUserId,
      globalRole: args.globalRole,
    });
  } catch (err) {
    if (err instanceof BoardDataSourceError) throw err;
    throw err;
  }

  const take = Math.min(
    BOARD_ACTIVITIES_MAX_LIMIT,
    Math.max(1, args.limit ?? BOARD_ACTIVITIES_DEFAULT_LIMIT),
  );
  const skip = Math.max(0, args.offset ?? 0);

  const where: Prisma.ActivityWhereInput = {
    AND: [
      { workspaceId: board.workspaceId },
      { archivedAt: null },
      dataSourceWhere,
    ],
  };

  const [total, rows] = await prisma.$transaction([
    prisma.activity.count({ where }),
    prisma.activity.findMany({
      where,
      select: SPRINT_ACTIVITY_LIST_SELECT,
      orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    }),
  ]);

  const avatarMap = await loadAvatarMetaByUserIds(collectReporterAssigneeIds(rows));
  const enriched = enrichActivityListRows(rows, avatarMap).map(withActiveSessionStartedAt);
  const items = await enrichActivitiesWithCardFields(enriched, board.configuration);
  return { items, activities: items, total, limit: take, offset: skip };
}
