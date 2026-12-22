import { boardPath } from '../../../platform/routing/canonical-path.js';
import type { Board, BoardColumn, BoardColumnStatusMapping } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { parseBoardCardExtraFields } from './board-card-extra-fields.js';
import { parseBoardDataSource } from './board-data-source.js';
import { isDefaultAssigneeFilterCurrentUser } from './kanban-board-configuration.js';

export type BoardColumnWithMappings = BoardColumn & {
  statusMappings: BoardColumnStatusMapping[];
};

export type BoardWithColumnsForApi = Board & {
  workspace?: { slug: string };
  columns: BoardColumnWithMappings[];
};

export const columnIncludeMappings = {
  statusMappings: { orderBy: { orderIndex: 'asc' as const } },
} as const;

export function columnToApiJson(column: BoardColumnWithMappings) {
  const ordered = [...column.statusMappings].sort((a, b) => a.orderIndex - b.orderIndex);
  return {
    id: column.id,
    boardId: column.boardId,
    name: column.name,
    color: column.color,
    orderIndex: column.orderIndex,
    wipLimit: column.wipLimit,
    maxLimit: column.maxLimit,
    createdAt: column.createdAt,
    updatedAt: column.updatedAt,
    statusMapping: ordered.map((m) => m.statusId),
  };
}

export function boardToApiJson(board: BoardWithColumnsForApi) {
  const cols = [...board.columns].sort((a, b) => a.orderIndex - b.orderIndex);
  return {
    id: board.id,
    canonicalPath: board.workspace && boardPath(board.workspace.slug, board.name, board.routeCode),
    name: board.name,
    type: board.type,
    workspaceId: board.workspaceId,
    ownerUserId: board.ownerUserId ?? null,
    archived: board.archived,
    configuration: board.configuration,
    defaultAssigneeFilterCurrentUser: isDefaultAssigneeFilterCurrentUser(board.configuration),
    dataSource: parseBoardDataSource(board.configuration),
    cardExtraFields: parseBoardCardExtraFields(board.configuration),
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    columns: cols.map(columnToApiJson),
  };
}

export async function validateStatusMappingForBoard(
  boardId: string,
  excludeColumnId: string | null,
  statusIds: string[]
): Promise<string | null> {
  if (!Array.isArray(statusIds)) return 'statusMapping must be an array';
  const uniq = new Set(statusIds);
  if (uniq.size !== statusIds.length) return 'statusMapping must not contain duplicate status IDs';

  const existing = await prisma.activityStatus.findMany({
    where: { id: { in: statusIds } },
    select: { id: true },
  });
  if (existing.length !== statusIds.length) return 'One or more status IDs are invalid';

  const conflicts = await prisma.boardColumnStatusMapping.findMany({
    where: {
      boardId,
      statusId: { in: statusIds },
      ...(excludeColumnId ? { boardColumnId: { not: excludeColumnId } } : {}),
    },
    select: { statusId: true, boardColumnId: true },
  });
  if (conflicts.length > 0) {
    return 'A status is already mapped to another column on this board';
  }
  return null;
}
