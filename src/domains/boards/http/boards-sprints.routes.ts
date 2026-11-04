import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  BoardActivitiesError,
  listBoardActivitiesPage,
} from '../shared/board-activities.service.js';
import { BoardDataSourceError } from '../shared/board-data-source.js';
import {
  SprintServiceError,
  createPlannedSprint,
  listBacklogActivitiesPage,
  listSprintsForBoard,
} from '../shared/sprints.service.js';
import {
  BACKLOG_DEFAULT_LIMIT,
  parseSprintListPageQuery,
} from '../shared/sprint-list-pagination.js';
import { getBoardSprintMetricsOverview } from '../shared/sprint-metrics.service.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

function sendSprintError(res: any, err: unknown): boolean {
  if (err instanceof SprintServiceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return true;
  }
  return false;
}

async function assertBoardReadable(req: any, boardId: string) {
  const board = await prisma.board.findUnique({
    where: { id: boardId },
    select: { workspaceId: true, workspace: { select: { lifecycleStatus: true } } },
  });
  if (!board || board.workspace.lifecycleStatus === 'ARCHIVED') {
    return { ok: false as const, status: 404, body: { error: 'Board not found' } };
  }
  try {
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, board.workspaceId);
  } catch (err) {
    if (err instanceof WorkspaceAuthzError) {
      return { ok: false as const, status: err.statusCode, body: { success: false, message: err.message } };
    }
    throw err;
  }
  return { ok: true as const, workspaceId: board.workspaceId };
}

// GET /api/boards/:id/sprints
router.get('/:id/sprints', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertBoardReadable(req, req.params.id);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const sprints = await listSprintsForBoard(req.params.id);
    return res.json(sprints);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('List sprints error:', err);
    res.status(500).json({ error: 'Failed to list sprints' });
  }
});

// POST /api/boards/:id/sprints
router.post('/:id/sprints', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertBoardReadable(req, req.params.id);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const sprint = await createPlannedSprint(
      req.params.id,
      {
        name: req.body?.name,
        goal: req.body?.goal,
        startDate: req.body?.startDate,
        endDate: req.body?.endDate,
      },
      req.user.userId,
    );
    return res.status(201).json(sprint);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Create sprint error:', err);
    res.status(500).json({ error: 'Failed to create sprint' });
  }
});

// GET /api/boards/:id/sprint-metrics/overview
router.get('/:id/sprint-metrics/overview', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertBoardReadable(req, req.params.id);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const overview = await getBoardSprintMetricsOverview(req.params.id);
    return res.json(overview);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Sprint metrics overview error:', err);
    res.status(500).json({ error: 'Failed to load sprint metrics overview' });
  }
});

// GET /api/boards/:id/backlog-activities
router.get('/:id/backlog-activities', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertBoardReadable(req, req.params.id);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const query = parseSprintListPageQuery(req.query, BACKLOG_DEFAULT_LIMIT);
    const page = await listBacklogActivitiesPage(req.params.id, query, {
      viewerUserId: req.user.userId,
      globalRole: req.user.globalRole,
    });
    return res.json(page);
  } catch (err) {
    if (err instanceof BoardDataSourceError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    if (sendSprintError(res, err)) return;
    console.error('List backlog activities error:', err);
    res.status(500).json({ error: 'Failed to list backlog activities' });
  }
});

// GET /api/boards/:id/activities — Kanban/board flat list with dataSource filter (NG-739)
router.get('/:id/activities', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertBoardReadable(req, req.params.id);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const rawLimit = parseInt(String(req.query.limit ?? ''), 10);
    const rawOffset = parseInt(String(req.query.offset ?? '0'), 10);
    const page = await listBoardActivitiesPage({
      boardId: req.params.id,
      viewerUserId: req.user.userId,
      globalRole: req.user.globalRole,
      limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
      offset: Number.isFinite(rawOffset) ? rawOffset : 0,
    });
    return res.json(page);
  } catch (err) {
    if (err instanceof BoardDataSourceError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    if (err instanceof BoardActivitiesError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('List board activities error:', err);
    res.status(500).json({ error: 'Failed to list board activities' });
  }
});

export default router;
