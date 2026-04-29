import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireWorkspaceAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';

const router = Router();

async function getWorkspaceStatuses(workspaceId: string): Promise<string[]> {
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

async function createDefaultKanbanColumns(boardId: string, workspaceId: string): Promise<void> {
  const statusIds = await getWorkspaceStatuses(workspaceId);
  
  if (statusIds.length === 0) {
    return;
  }

  const statuses = await prisma.activityStatus.findMany({
    where: { id: { in: statusIds } },
  });

  const todoStatus = statuses.find(s => s.key === 'TODO');
  const blueStatuses = statuses.filter(s => s.category === 'IN_PROGRESS').map(s => s.id);
  const grayStatuses = statuses.filter(s => s.category === 'TODO' && s.key !== 'TODO').map(s => s.id);
  const greenStatuses = statuses.filter(s => s.category === 'DONE').map(s => s.id);

  const columns = [];

  if (todoStatus) {
    columns.push({
      boardId,
      name: 'To Do',
      orderIndex: 0,
      statusMapping: [todoStatus.id],
      wipLimit: null,
      maxLimit: null,
    });
  }

  if (blueStatuses.length > 0) {
    columns.push({
      boardId,
      name: 'In Progress',
      orderIndex: 1,
      statusMapping: blueStatuses,
      wipLimit: null,
      maxLimit: null,
    });
  }

  if (grayStatuses.length > 0) {
    columns.push({
      boardId,
      name: 'On Hold',
      orderIndex: 2,
      statusMapping: grayStatuses,
      wipLimit: null,
      maxLimit: null,
    });
  }

  if (greenStatuses.length > 0) {
    columns.push({
      boardId,
      name: 'Done',
      color: '#D5E8D4',
      orderIndex: 3,
      statusMapping: greenStatuses,
      wipLimit: null,
      maxLimit: null,
    });
  }

  if (columns.length > 0) {
    await prisma.boardColumn.createMany({
      data: columns,
    });
  }
}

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
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(boards);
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
        },
      },
    });

    if (!board) {
      return res.status(404).json({ error: 'Board not found' });
    }

    res.json(board);
  } catch (error: any) {
    console.error('Get board error:', error);
    res.status(500).json({ error: 'Failed to fetch board' });
  }
});

// POST /api/boards - Create board (Workspace Admin or System Admin only)
router.post('/', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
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

    const board = await prisma.board.create({
      data: {
        name,
        type,
        workspaceId,
        configuration: {},
      },
    });

    if (type === 'KANBAN') {
      await createDefaultKanbanColumns(board.id, workspaceId);
    }

    const boardWithColumns = await prisma.board.findUnique({
      where: { id: board.id },
      include: {
        columns: {
          orderBy: { orderIndex: 'asc' },
        },
      },
    });

    res.status(201).json(boardWithColumns);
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
