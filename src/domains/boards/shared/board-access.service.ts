import { boardPath } from '../../../platform/routing/canonical-path.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  can,
  listDiscoverableWorkspaceIds,
} from '../../../platform/authz/workspace-authz.service.js';

type GlobalRole = string | undefined;

export type HubBoardCapabilities = {
  canManageBoards: boolean;
};

export type HubBoardRow = {
  canonicalPath: string;
  id: string;
  name: string;
  type: string;
  workspaceId: string;
  createdAt: Date;
  updatedAt: Date;
  activityCount: number;
  workspace: { name: string; slug: string };
  capabilities: HubBoardCapabilities;
};

export type HubBoardsPage = {
  items: HubBoardRow[];
  /** Total boards matching RBAC + filters (post-filter; Critical 7). */
  totalCount: number;
  offset: number;
  limit: number;
  /** Next offset, or null when no further pages. */
  nextOffset: number | null;
};

function statusIdsFromColumnMappings(columns: { statusMappings: { statusId: string }[] }[]): string[] {
  const ids = new Set<string>();
  for (const col of columns) {
    for (const m of col.statusMappings ?? []) {
      if (typeof m.statusId === 'string' && m.statusId.length > 0) ids.add(m.statusId);
    }
  }
  return [...ids];
}

/**
 * NG-046 — aggregated board hub: discoverable workspaces only, ARCHIVED excluded via discovery,
 * optional type filter, offset pagination, per-row capabilities (no N× capabilities calls).
 */
export async function listAggregatedBoardsPage(
  userId: string,
  globalRole: GlobalRole,
  options: { type?: string; offset: number; limit: number }
): Promise<HubBoardsPage> {
  const { type, offset, limit } = options;

  const discoverableIds = await listDiscoverableWorkspaceIds(userId, globalRole);
  if (discoverableIds.length === 0) {
    return { items: [], totalCount: 0, offset, limit, nextOffset: null };
  }

  const whereBoard = {
    workspaceId: { in: discoverableIds },
    archived: false,
    ...(type && typeof type === 'string' && type.length > 0 ? { type } : {}),
  };

  const totalCount = await prisma.board.count({ where: whereBoard });

  const boards = await prisma.board.findMany({
    where: whereBoard,
    include: {
      columns: {
        select: {
          statusMappings: { select: { statusId: true } },
        },
      },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    skip: offset,
    take: limit,
  });

  const workspaceIds = [...new Set(boards.map((b) => b.workspaceId))];
  const workspaces = await prisma.workspace.findMany({
    where: { id: { in: workspaceIds } },
    select: { id: true, name: true, slug: true },
  });
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const boardById = new Map(boards.map((b) => [b.id, b]));

  const manageCache = new Map<string, boolean>();
  const resolveManage = async (workspaceId: string) => {
    const hit = manageCache.get(workspaceId);
    if (hit !== undefined) return hit;
    const v = await can(userId, globalRole, workspaceId, 'MANAGE_BOARDS');
    manageCache.set(workspaceId, v);
    return v;
  };

  const statusToBoardIds = new Map<string, string[]>();
  for (const b of boards) {
    const statusIds = statusIdsFromColumnMappings(b.columns);
    for (const sid of statusIds) {
      const list = statusToBoardIds.get(sid);
      if (list) list.push(b.id);
      else statusToBoardIds.set(sid, [b.id]);
    }
  }

  const uniqueStatusIds = [...statusToBoardIds.keys()];
  const activityByBoard = new Map<string, number>();
  for (const b of boards) activityByBoard.set(b.id, 0);

  if (uniqueStatusIds.length > 0 && workspaceIds.length > 0) {
    const grouped = await prisma.activity.groupBy({
      by: ['workspaceId', 'currentStatusId'],
      where: {
        workspaceId: { in: workspaceIds },
        currentStatusId: { in: uniqueStatusIds },
      },
      _count: { _all: true },
    });

    for (const row of grouped) {
      const sid = row.currentStatusId;
      if (!sid) continue;
      const boardIds = statusToBoardIds.get(sid);
      if (!boardIds) continue;
      const n = row._count._all;
      for (const bid of boardIds) {
        const board = boardById.get(bid);
        if (!board || board.workspaceId !== row.workspaceId) continue;
        activityByBoard.set(bid, (activityByBoard.get(bid) || 0) + n);
      }
    }
  }

  const items: HubBoardRow[] = [];
  for (const b of boards) {
    const ws = wsById.get(b.workspaceId);
    if (!ws) continue;
    const canManageBoards = await resolveManage(b.workspaceId);
    items.push({
      canonicalPath: boardPath(ws.slug, b.name, b.routeCode),
      id: b.id,
      name: b.name,
      type: b.type,
      workspaceId: b.workspaceId,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      activityCount: activityByBoard.get(b.id) ?? 0,
      workspace: { name: ws.name, slug: ws.slug },
      capabilities: { canManageBoards },
    });
  }

  const nextOffset = offset + items.length < totalCount ? offset + limit : null;

  return {
    items,
    totalCount,
    offset,
    limit,
    nextOffset,
  };
}
