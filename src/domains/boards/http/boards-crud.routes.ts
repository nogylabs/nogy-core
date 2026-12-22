import { queueConfiguration } from '../shared/queue-configuration.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';
import { authenticateToken, requireWorkspaceAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { boardToApiJson, columnIncludeMappings, type BoardWithColumnsForApi } from '../shared/board-column-api.js';
import { listAggregatedBoardsPage } from '../shared/board-access.service.js';
import {
  createColumnWithMappings,
  createDefaultKanbanColumns,
  createDefaultBoardColumnsByStatusColor,
  ensurePlaceholderKanbanColumnsIfEmpty,
} from '../shared/board-default-kanban-columns.js';
import {
  BoardCardExtraFieldsError,
  validateBoardCardExtraFieldsInput,
} from '../shared/board-card-extra-fields.js';
import {
  assertActivityTypeIdsInWorkspace,
  BoardDataSourceError,
  mergeConfigurationWithDataSource,
  validateBoardDataSourceInput,
} from '../shared/board-data-source.js';
import {
  defaultKanbanConfigurationForNewBoard,
  mergeKanbanBoardConfiguration,
  type KanbanBoardConfiguration,
} from '../shared/kanban-board-configuration.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

function parseHubPagination(req: { query: Record<string, unknown> }): { offset: number; limit: number; type?: string } {
  const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
  const rawOffset = Number.parseInt(String(req.query.offset ?? '0'), 10);
  const limit = Math.min(100, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 50));
  const offset = Math.max(0, Number.isFinite(rawOffset) ? rawOffset : 0);
  const type = typeof req.query.type === 'string' && req.query.type.length > 0 ? req.query.type : undefined;
  return { offset, limit, type };
}

// GET /api/boards — NG-046: without `workspaceId`, aggregated hub (RBAC + pagination + row capabilities).
// With `workspaceId`, legacy workspace-scoped list (same bar as workspace route; prefer `/api/workspaces/:id/boards`).
router.get('/', authenticateToken, async (req: any, res) => {
  try {
    const { workspaceId } = req.query;

    if (typeof workspaceId === 'string' && workspaceId.length > 0) {
      try {
        await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
      } catch (err) {
        if (sendAuthz(res, err)) return;
        throw err;
      }

      const workspace = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, lifecycleStatus: true },
      });
      if (!workspace) {
        return res.status(404).json({ error: 'Workspace not found' });
      }
      if (workspace.lifecycleStatus === 'ARCHIVED') {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      const boards = await prisma.board.findMany({
        where: {
          workspaceId,
          archived: false,
        },
        include: {
          workspace: { select: { slug: true } },
          columns: {
            orderBy: { orderIndex: 'asc' },
            include: columnIncludeMappings,
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return res.json(boards.map((b) => boardToApiJson(b as BoardWithColumnsForApi)));
    }

    const { offset, limit, type } = parseHubPagination(req);
    const page = await listAggregatedBoardsPage(req.user.userId, req.user.globalRole, {
      offset,
      limit,
      type,
    });
    return res.json(page);
  } catch (error: any) {
    console.error('Get boards error:', error);
    res.status(500).json({ error: 'Failed to fetch boards' });
  }
});

// GET /api/boards/:id - Get board with columns
router.get('/:id', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;

    const board = await prisma.board.findUnique({
      where: { id },
      include: {
        workspace: { select: { slug: true, lifecycleStatus: true } },
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
    });

    if (!board) {
      return res.status(404).json({ error: 'Board not found' });
    }

    if (board.workspace.lifecycleStatus === 'ARCHIVED') {
      return res.status(404).json({ error: 'Board not found' });
    }

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, board.workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    if (board.type==='QUEUE') await queueConfiguration(board.workspaceId,board.configuration,req.user.userId);
    res.json(boardToApiJson(board as BoardWithColumnsForApi));
  } catch (error: any) {
    if (error instanceof BoardDataSourceError) return res.status(error.statusCode).json({error:error.message});
    console.error('Get board error:', error);
    res.status(500).json({ error: 'Failed to fetch board' });
  }
});

// POST /api/boards/:id/clone — duplicate board in same workspace (name suffix " (copy)")
router.post(
  '/:id/clone',
  authenticateToken,
  requireWorkspaceAdminOrSystemAdmin(),
  async (req: any, res) => {
    try {
      const { id: sourceId } = req.params;

      const source = await prisma.board.findUnique({
        where: { id: sourceId },
        include: {
          columns: {
            orderBy: { orderIndex: 'asc' },
            include: columnIncludeMappings,
          },
        },
      });

      if (!source || source.archived) {
        return res.status(404).json({ error: 'Board not found' });
      }

      if (source.type==='QUEUE') await queueConfiguration(source.workspaceId,source.configuration,req.user.userId);
      const newName = `${source.name} (copy)`;

      const ownerUserId = req.user?.userId ?? null;

      const routed = await allocateRoutedIdentity(prisma.board);
      const board = await prisma.board.create({
        data: {
          id: routed.id,
          routeCode: routed.routeCode,
          name: newName,
          type: source.type,
          workspaceId: source.workspaceId,
          configuration: (source.configuration as object) ?? {},
          archived: false,
          ...(ownerUserId ? { ownerUserId } : {}),
        },
      });

      if (source.type === 'KANBAN' && source.columns.length > 0) {
        for (const col of source.columns) {
          const ordered = [...col.statusMappings].sort((a, b) => a.orderIndex - b.orderIndex);
          await createColumnWithMappings(board.id, {
            name: col.name,
            orderIndex: col.orderIndex,
            statusIds: ordered.map((m) => m.statusId),
            color: col.color,
            wipLimit: col.wipLimit,
            maxLimit: col.maxLimit,
          });
        }
      } else if (source.type === 'KANBAN') {
        await createDefaultKanbanColumns(board.id, source.workspaceId);
        await ensurePlaceholderKanbanColumnsIfEmpty(board.id);
      }

      const boardWithColumns = await prisma.board.findUnique({
        where: { id: board.id },
        include: {
          workspace: { select: { slug: true } },
          columns: {
            orderBy: { orderIndex: 'asc' },
            include: columnIncludeMappings,
          },
        },
      });

      res.status(201).json(boardToApiJson(boardWithColumns as BoardWithColumnsForApi));
    } catch (error: any) {
      if (error instanceof BoardDataSourceError) return res.status(error.statusCode).json({error:error.message});
      console.error('Clone board error:', error);
      res.status(500).json({ error: 'Failed to clone board' });
    }
  }
);

// POST /api/boards - Create board (Workspace Admin or System Admin only)
router.post('/', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req: any, res) => {
  try {
    const { name, type, workspaceId, dataSource: dataSourceBody } = req.body;

    if (!name || !type || !workspaceId) {
      return res.status(400).json({ error: 'name, type, and workspaceId are required' });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    let dataSource;
    try {
      dataSource = validateBoardDataSourceInput(dataSourceBody ?? { mode: 'ALL' });
    } catch (err) {
      if (err instanceof BoardDataSourceError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      throw err;
    }
    if (dataSource.mode === 'TYPES') {
      await assertActivityTypeIdsInWorkspace(workspaceId, dataSource.activityTypeIds);
    }

    const ownerUserId = req.user?.userId;
    const baseConfig = type==='QUEUE' ? await queueConfiguration(workspaceId,{...req.body.configuration,dataSource},req.user.userId) :
      type === 'KANBAN' ? defaultKanbanConfigurationForNewBoard(false, dataSource) : mergeConfigurationWithDataSource({}, dataSource);

    const routed = await allocateRoutedIdentity(prisma.board);
    const board = await prisma.board.create({
      data: {
        id: routed.id,
        routeCode: routed.routeCode,
        name,
        type,
        workspaceId,
        configuration: baseConfig,
        ...(ownerUserId ? { ownerUserId } : {}),
      },
    });

    if (type === 'KANBAN') {
      await createDefaultKanbanColumns(board.id, workspaceId);
      await ensurePlaceholderKanbanColumnsIfEmpty(board.id, 'KANBAN');
    } else if (type === 'SCRUM') {
      await createDefaultBoardColumnsByStatusColor(board.id, workspaceId, 'SCRUM');
      await ensurePlaceholderKanbanColumnsIfEmpty(board.id, 'SCRUM');
    }

    const boardWithColumns = await prisma.board.findUnique({
      where: { id: board.id },
      include: {
        workspace: { select: { slug: true } },
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
    });

    res.status(201).json(boardToApiJson(boardWithColumns as BoardWithColumnsForApi));
  } catch (error: any) {
    if (error instanceof BoardDataSourceError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('Create board error:', error);
    res.status(500).json({ error: 'Failed to create board' });
  }
});

// PATCH /api/boards/:id - Update board (Workspace Admin or System Admin only)
router.patch('/:id', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, configuration } = req.body;

    const board = await prisma.board.findUnique({
      where: { id },
    });

    if (!board) {
      return res.status(404).json({ error: 'Board not found' });
    }

    const updateData: { name?: string; configuration?: ReturnType<typeof mergeKanbanBoardConfiguration> } = {};
    if (name) updateData.name = name;
    if (board.type==='QUEUE') {
      const queue=await queueConfiguration(board.workspaceId,{...(board.configuration as object),...configuration},(req as any).user.userId);
      await prisma.board.update({where:{id},data:{...(name ? {name}:{}),configuration:queue}});
      return res.json({...board,name:name || board.name,configuration:queue,columns:[]});
    }
    if (configuration !== undefined && typeof configuration === 'object' && configuration !== null) {
      const patch = configuration as Partial<KanbanBoardConfiguration>;
      if (patch.dataSource !== undefined) {
        const ds = validateBoardDataSourceInput(patch.dataSource);
        if (ds.mode === 'TYPES') {
          await assertActivityTypeIdsInWorkspace(board.workspaceId, ds.activityTypeIds);
        }
      }
      if (patch.cardExtraFields !== undefined) {
        validateBoardCardExtraFieldsInput(patch.cardExtraFields);
      }
      updateData.configuration = mergeKanbanBoardConfiguration(board.configuration, patch);
    }

    await prisma.board.update({
      where: { id },
      data: updateData,
    });

    const withColumns = await prisma.board.findUnique({
      where: { id },
      include: {
        workspace: { select: { slug: true } },
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
    });

    if (!withColumns) {
      return res.status(404).json({ error: 'Board not found' });
    }

    res.json(boardToApiJson(withColumns as BoardWithColumnsForApi));
  } catch (error: any) {
    if (error instanceof BoardDataSourceError || error instanceof BoardCardExtraFieldsError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('Update board error:', error);
    res.status(500).json({ error: 'Failed to update board' });
  }
});

// DELETE /api/boards/:id - Archive board (Workspace Admin or System Admin only)
router.delete('/:id', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id } = req.params;

    const board = await prisma.board.findUnique({
      where: { id },
    });

    if (!board) {
      return res.status(404).json({ error: 'Board not found' });
    }

    await prisma.board.update({
      where: { id },
      data: { archived: true },
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Archive board error:', error);
    res.status(500).json({ error: 'Failed to archive board' });
  }
});

export default router;
