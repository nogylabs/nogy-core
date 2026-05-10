import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireWorkspaceAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { boardToApiJson, columnIncludeMappings, type BoardWithColumnsForApi } from '../shared/board-column-api.js';
import {
  createColumnWithMappings,
  createDefaultKanbanColumns,
  ensurePlaceholderKanbanColumnsIfEmpty,
} from '../shared/board-default-kanban-columns.js';

const router = Router();

// GET /api/boards - List boards for workspace
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.query;

    if (!workspaceId || typeof workspaceId !== 'string') {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    const boards = await prisma.board.findMany({
      where: {
        workspaceId,
        archived: false,
      },
      include: {
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(boards.map((b) => boardToApiJson(b as BoardWithColumnsForApi)));
  } catch (error: any) {
    console.error('Get boards error:', error);
    res.status(500).json({ error: 'Failed to fetch boards' });
  }
});

// GET /api/boards/:id - Get board with columns
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const board = await prisma.board.findUnique({
      where: { id },
      include: {
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
    });

    if (!board) {
      return res.status(404).json({ error: 'Board not found' });
    }

    res.json(boardToApiJson(board as BoardWithColumnsForApi));
  } catch (error: any) {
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

      const newName = `${source.name} (copy)`;

      const ownerUserId = req.user?.userId ?? null;

      const board = await prisma.board.create({
        data: {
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
          columns: {
            orderBy: { orderIndex: 'asc' },
            include: columnIncludeMappings,
          },
        },
      });

      res.status(201).json(boardToApiJson(boardWithColumns as BoardWithColumnsForApi));
    } catch (error: any) {
      console.error('Clone board error:', error);
      res.status(500).json({ error: 'Failed to clone board' });
    }
  }
);

// POST /api/boards - Create board (Workspace Admin or System Admin only)
router.post('/', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req: any, res) => {
  try {
    const { name, type, workspaceId } = req.body;

    if (!name || !type || !workspaceId) {
      return res.status(400).json({ error: 'name, type, and workspaceId are required' });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const ownerUserId = req.user?.userId;

    const board = await prisma.board.create({
      data: {
        name,
        type,
        workspaceId,
        configuration: {},
        ...(ownerUserId ? { ownerUserId } : {}),
      },
    });

    if (type === 'KANBAN') {
      await createDefaultKanbanColumns(board.id, workspaceId);
      await ensurePlaceholderKanbanColumnsIfEmpty(board.id);
    }

    const boardWithColumns = await prisma.board.findUnique({
      where: { id: board.id },
      include: {
        columns: {
          orderBy: { orderIndex: 'asc' },
          include: columnIncludeMappings,
        },
      },
    });

    res.status(201).json(boardToApiJson(boardWithColumns as BoardWithColumnsForApi));
  } catch (error: any) {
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

    const updatedBoard = await prisma.board.update({
      where: { id },
      data: {
        ...(name && { name }),
        ...(configuration && { configuration }),
      },
    });

    res.json(updatedBoard);
  } catch (error: any) {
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
