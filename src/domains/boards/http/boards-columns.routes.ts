import { randomUUID } from 'crypto';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { buildEmailBranding } from '../../../platform/email/branding/build-email-branding.js';
import { getFrontendBaseUrl } from '../../../platform/email/frontend-url.js';
import { composeBoardSharedEmail } from '../../../platform/email/templates/board-shared.js';
import { emitPendingDomainEvent } from '../../notifications/domain-event.service.js';
import { authenticateToken, requireWorkspaceAdminOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { assertBoardPermission } from '../../../platform/authz/activity-authz.js';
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

    // NGDEV-467: every column must belong to this board (the board's workspace was authorized above).
    const owned = await prisma.boardColumn.count({ where: { id: { in: columnIds }, boardId: id } });
    if (owned !== new Set(columnIds).size) {
      return res.status(404).json({ error: 'Column not found' });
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
      await assertBoardPermission(
        { userId: req.user.userId, globalRole: req.user.globalRole },
        id,
        'MANAGE_BOARDS',
      );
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

    const base = getFrontendBaseUrl();
    const boardUrl = `${base}/workspaces/${board.workspaceId}/boards/${board.id}`;
    const sharerEmail = (req as any).user.email as string;

    const settingsRow = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        logoData: true,
        logoMimeType: true,
        applicationName: true,
        fromName: true,
        fromEmail: true,
        replyToEmail: true,
      },
    });
    const branding = buildEmailBranding(settingsRow, base);
    const emailResult = composeBoardSharedEmail(
      {
        sharerEmail,
        boardName: board.name,
        boardUrl,
        workspaceName: board.workspace.name,
      },
      branding,
    );

    const integrationEventId = randomUUID();
    await prisma.$transaction((tx) =>
      emitPendingDomainEvent(tx, {
        type: 'BOARD_SHARED_WITH_USER',
        integrationEventId,
        workspaceId: board.workspaceId,
        boardId: board.id,
        actorUserId: req.user.userId,
        dedupeKey: `board-share:${id}:${userId}:${integrationEventId}`,
        payload: {
          to: user.email,
          subject: emailResult.subject,
          text: emailResult.text,
          html: emailResult.html,
        },
      }),
    );

    res.json({ success: true, message: 'Board shared successfully' });
  } catch (error: any) {
    console.error('Share board error:', error);
    res.status(500).json({ error: 'Failed to share board' });
  }
});

export default router;
