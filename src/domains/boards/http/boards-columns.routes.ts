import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireWorkspaceAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  columnIncludeMappings,
  columnToApiJson,
  validateStatusMappingForBoard,
} from '../shared/board-column-api.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

// GET /api/boards/:id/columns - Get all columns for board
router.get('/:id/columns', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;

    const board = await prisma.board.findUnique({
      where: { id },
      select: {
        workspaceId: true,
        workspace: { select: { lifecycleStatus: true } },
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

    const columns = await prisma.boardColumn.findMany({
      where: { boardId: id },
      orderBy: { orderIndex: 'asc' },
      include: columnIncludeMappings,
    });

    res.json(columns.map(columnToApiJson));
  } catch (error: any) {
    console.error('Get columns error:', error);
    res.status(500).json({ error: 'Failed to fetch columns' });
  }
});

// POST /api/boards/:id/columns - Create column (Workspace Admin or System Admin only)
router.post('/:id/columns', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, statusMapping, wipLimit, maxLimit, orderIndex, color } = req.body;

    if (!name || !Array.isArray(statusMapping) || orderIndex === undefined) {
      return res.status(400).json({ error: 'name, statusMapping, and orderIndex are required' });
    }

    const err = await validateStatusMappingForBoard(id, null, statusMapping as string[]);
    if (err) return res.status(400).json({ error: err });

    const column = await prisma.boardColumn.create({
      data: {
        boardId: id,
        name,
        wipLimit: wipLimit || null,
        maxLimit: maxLimit || null,
        orderIndex,
        ...(color !== undefined && { color: color || null }),
        statusMappings: {
          create: (statusMapping as string[]).map((statusId, idx) => ({
            boardId: id,
            statusId,
            orderIndex: idx,
          })),
        },
      },
      include: columnIncludeMappings,
    });

    res.status(201).json(columnToApiJson(column));
  } catch (error: any) {
    console.error('Create column error:', error);
    res.status(500).json({ error: 'Failed to create column' });
  }
});

// PATCH /api/boards/:id/columns/reorder — register before `/:columnId` so "reorder" is not captured as a column id
router.patch('/:id/columns/reorder', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id } = req.params;
    const { columnIds } = req.body;

    if (!Array.isArray(columnIds)) {
      return res.status(400).json({ error: 'columnIds must be an array' });
    }

    await prisma.$transaction(
      columnIds.map((columnId: string, index: number) =>
        prisma.boardColumn.update({
          where: { id: columnId },
          data: { orderIndex: index },
        })
      )
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Reorder columns error:', error);
    res.status(500).json({ error: 'Failed to reorder columns' });
  }
});

// PATCH /api/boards/:id/columns/:columnId - Update column (Workspace Admin or System Admin only)
router.patch('/:id/columns/:columnId', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id, columnId } = req.params;
    const { name, statusMapping, wipLimit, maxLimit, color } = req.body;

    const column = await prisma.boardColumn.findUnique({
      where: { id: columnId },
    });

    if (!column || column.boardId !== id) {
      return res.status(404).json({ error: 'Column not found' });
    }

    if (statusMapping !== undefined) {
      if (!Array.isArray(statusMapping)) {
        return res.status(400).json({ error: 'statusMapping must be an array' });
      }
      const err = await validateStatusMappingForBoard(id, columnId, statusMapping as string[]);
      if (err) return res.status(400).json({ error: err });
    }

    const updatedColumn = await prisma.$transaction(async (tx) => {
      if (statusMapping !== undefined) {
        await tx.boardColumnStatusMapping.deleteMany({ where: { boardColumnId: columnId } });
        if ((statusMapping as string[]).length > 0) {
          await tx.boardColumnStatusMapping.createMany({
            data: (statusMapping as string[]).map((statusId, idx) => ({
              boardColumnId: columnId,
              boardId: id,
              statusId,
              orderIndex: idx,
            })),
          });
        }
      }

      return tx.boardColumn.update({
        where: { id: columnId },
        data: {
          ...(name && { name }),
          ...(wipLimit !== undefined && { wipLimit: wipLimit || null }),
          ...(maxLimit !== undefined && { maxLimit: maxLimit || null }),
          ...(color !== undefined && { color: color || null }),
        },
        include: columnIncludeMappings,
      });
    });

    res.json(columnToApiJson(updatedColumn));
  } catch (error: any) {
    console.error('Update column error:', error);
    res.status(500).json({ error: 'Failed to update column' });
  }
});

// DELETE /api/boards/:id/columns/:columnId - Delete column (Workspace Admin or System Admin only)
router.delete('/:id/columns/:columnId', authenticateToken, requireWorkspaceAdminOrSystemAdmin(), async (req, res) => {
  try {
    const { id, columnId } = req.params;

    const column = await prisma.boardColumn.findUnique({
      where: { id: columnId },
    });

    if (!column || column.boardId !== id) {
      return res.status(404).json({ error: 'Column not found' });
    }

    await prisma.boardColumn.delete({
      where: { id: columnId },
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete column error:', error);
    res.status(500).json({ error: 'Failed to delete column' });
  }
});

// POST /api/boards/:id/share - Share board with user via email
router.post('/:id/share', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    const board = await prisma.board.findUnique({
      where: { id },
      include: {
        workspace: true,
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

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3003';
    const boardUrl = `${frontendUrl}/workspaces/${board.workspaceId}/boards/${board.id}`;

    const { sendEmail } = await import('../../../platform/email/email.service.js');
    const emailSent = await sendEmail({
      to: user.email,
      subject: `${(req as any).user.email} shared a Kanban board with you`,
      text: `${(req as any).user.email} shared the board "${board.name}" with you.\n\nView board: ${boardUrl}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #111827;">Board Shared</h2>
          <p style="color: #344054; font-size: 14px;">
            ${(req as any).user.email} shared the board <strong>"${board.name}"</strong> with you.
          </p>
          <p style="color: #344054; font-size: 14px;">
            <a href="${boardUrl}" style="color: #3B82F6; text-decoration: none;">View Board →</a>
          </p>
          <p style="color: #667085; font-size: 12px; margin-top: 24px;">
            This board is in the workspace: ${board.workspace.name}
          </p>
        </div>
      `,
    });

    if (!emailSent) {
      return res.status(500).json({ error: 'Failed to send email notification' });
    }

    res.json({ success: true, message: 'Board shared successfully' });
  } catch (error: any) {
    console.error('Share board error:', error);
    res.status(500).json({ error: 'Failed to share board' });
  }
});

export default router;
