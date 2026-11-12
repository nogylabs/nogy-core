import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createRetroCard,
  deleteRetroCard,
  listRetroCards,
  updateRetroCard,
} from '../shared/sprint-retro.service.js';
import { getSprintMetrics } from '../shared/sprint-metrics.service.js';
import { BoardDataSourceError } from '../shared/board-data-source.js';
import {
  SprintServiceError,
  addActivitiesToSprint,
  completeSprint,
  completeSprintWithReview,
  deletePlannedSprint,
  getBoardWorkspaceIdFromSprint,
  listSprintActivities,
  listSprintActivitiesHistorical,
  listSprintActivitiesPage,
  removeActivitiesBulk,
  removeActivityFromSprint,
  startSprint,
  updateSprint,
  type RolloverTarget,
} from '../shared/sprints.service.js';
import {
  SPRINT_COLUMN_DEFAULT_LIMIT,
  parseSprintListPageQuery,
} from '../shared/sprint-list-pagination.js';

const router = Router();

function wantsPaginatedSprintActivitiesQuery(query: Record<string, unknown>): boolean {
  if (query.scope === 'historical') return false;
  return (
    query.limit != null ||
    query.offset != null ||
    (typeof query.assigneeIds === 'string' && query.assigneeIds.length > 0) ||
    (typeof query.search === 'string' && query.search.trim().length > 0)
  );
}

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

async function loadSprintForAuth(sprintId: string) {
  return prisma.sprint.findUnique({
    where: { id: sprintId },
    include: {
      board: { include: { workspace: { select: { lifecycleStatus: true } } } },
    },
  });
}

async function assertSprintReadable(req: any, sprintId: string) {
  const sprint = await loadSprintForAuth(sprintId);
  if (!sprint || sprint.board.workspace.lifecycleStatus === 'ARCHIVED') {
    return { ok: false as const, status: 404, body: { error: 'Sprint not found' } };
  }
  try {
    await assertWorkspaceReadable(
      req.user.userId,
      req.user.globalRole,
      getBoardWorkspaceIdFromSprint(sprint),
    );
  } catch (err) {
    if (err instanceof WorkspaceAuthzError) {
      return { ok: false as const, status: err.statusCode, body: { success: false, message: err.message } };
    }
    throw err;
  }
  return { ok: true as const, sprint };
}

function parseRolloverTarget(body: any): RolloverTarget {
  const raw = body?.rolloverTarget;
  if (raw === 'NEXT_SPRINT') return 'NEXT_SPRINT';
  return 'BACKLOG';
}

// GET /api/sprints/:sprintId/metrics
router.get('/:sprintId/metrics', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const metrics = await getSprintMetrics(req.params.sprintId);
    return res.json(metrics);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Sprint metrics error:', err);
    res.status(500).json({ error: 'Failed to load sprint metrics' });
  }
});

// POST /api/sprints/:sprintId/complete
router.post('/:sprintId/complete', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const result = await completeSprint(
      req.params.sprintId,
      parseRolloverTarget(req.body),
      req.user.userId,
    );
    return res.json(result);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Complete sprint error:', err);
    res.status(500).json({ error: 'Failed to complete sprint' });
  }
});

// POST /api/sprints/:sprintId/complete-with-review
router.post('/:sprintId/complete-with-review', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const result = await completeSprintWithReview(
      req.params.sprintId,
      parseRolloverTarget(req.body),
      req.user.userId,
    );
    return res.json(result);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Complete sprint with review error:', err);
    res.status(500).json({ error: 'Failed to complete sprint with review' });
  }
});

// GET /api/sprints/:sprintId/retro/cards
router.get('/:sprintId/retro/cards', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const items = await listRetroCards(req.params.sprintId);
    return res.json({ items });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('List retro cards error:', err);
    res.status(500).json({ error: 'Failed to list retro cards' });
  }
});

// POST /api/sprints/:sprintId/retro/cards
router.post('/:sprintId/retro/cards', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const card = await createRetroCard(
      req.params.sprintId,
      {
        columnKey: req.body?.columnKey,
        content: req.body?.content,
        isAnonymous: req.body?.isAnonymous,
      },
      req.user.userId,
    );
    return res.status(201).json(card);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Create retro card error:', err);
    res.status(500).json({ error: 'Failed to create retro card' });
  }
});

// PATCH /api/sprints/:sprintId/retro/cards/:cardId
router.patch('/:sprintId/retro/cards/:cardId', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const card = await updateRetroCard(req.params.sprintId, req.params.cardId, {
      columnKey: req.body?.columnKey,
      content: req.body?.content,
      isAnonymous: req.body?.isAnonymous,
    });
    return res.json(card);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Update retro card error:', err);
    res.status(500).json({ error: 'Failed to update retro card' });
  }
});

// DELETE /api/sprints/:sprintId/retro/cards/:cardId
router.delete('/:sprintId/retro/cards/:cardId', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    await deleteRetroCard(req.params.sprintId, req.params.cardId);
    return res.json({ success: true });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Delete retro card error:', err);
    res.status(500).json({ error: 'Failed to delete retro card' });
  }
});

// PATCH /api/sprints/:sprintId
router.patch('/:sprintId', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const sprint = await updateSprint(req.params.sprintId, {
      name: req.body?.name,
      goal: req.body?.goal,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
    });
    return res.json(sprint);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Update sprint error:', err);
    res.status(500).json({ error: 'Failed to update sprint' });
  }
});

// DELETE /api/sprints/:sprintId — PLANNED only (NG-760)
router.delete('/:sprintId', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const result = await deletePlannedSprint(req.params.sprintId);
    return res.json(result);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Delete sprint error:', err);
    res.status(500).json({ error: 'Failed to delete sprint' });
  }
});

// POST /api/sprints/:sprintId/start
router.post('/:sprintId/start', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const sprint = await startSprint(
      req.params.sprintId,
      {
        startDate: req.body?.startDate,
        endDate: req.body?.endDate,
      },
      req.user.userId,
    );
    return res.json(sprint);
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Start sprint error:', err);
    res.status(500).json({ error: 'Failed to start sprint' });
  }
});

// GET /api/sprints/:sprintId/activities
router.get('/:sprintId/activities', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
    if (scope === 'historical') {
      const items = await listSprintActivitiesHistorical(req.params.sprintId);
      return res.json({ items, total: items.length, limit: items.length, offset: 0, hasMore: false });
    }
    const viewer = { viewerUserId: req.user.userId as string, globalRole: req.user.globalRole as string | undefined };
    if (wantsPaginatedSprintActivitiesQuery(req.query)) {
      const query = parseSprintListPageQuery(req.query, SPRINT_COLUMN_DEFAULT_LIMIT);
      const page = await listSprintActivitiesPage(req.params.sprintId, query, viewer);
      return res.json(page);
    }
    const items = await listSprintActivities(req.params.sprintId, viewer);
    return res.json({ items, total: items.length, limit: items.length, offset: 0, hasMore: false });
  } catch (err) {
    if (err instanceof BoardDataSourceError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    if (sendSprintError(res, err)) return;
    console.error('List sprint activities error:', err);
    res.status(500).json({ error: 'Failed to list sprint activities' });
  }
});

// POST /api/sprints/:sprintId/activities
router.post('/:sprintId/activities', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const activityIds: string[] = Array.isArray(req.body?.activityIds)
      ? req.body.activityIds
      : req.body?.activityId
        ? [req.body.activityId]
        : [];

    const items = await addActivitiesToSprint(req.params.sprintId, activityIds, req.user.userId);
    return res.status(201).json({ items });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Add sprint activities error:', err);
    res.status(500).json({ error: 'Failed to add activities to sprint' });
  }
});

// POST /api/sprints/:sprintId/activities/remove-bulk
router.post('/:sprintId/activities/remove-bulk', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const activityIds: string[] = Array.isArray(req.body?.activityIds) ? req.body.activityIds : [];
    await removeActivitiesBulk(req.params.sprintId, activityIds, req.user.userId);
    return res.json({ success: true });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Remove sprint activities bulk error:', err);
    res.status(500).json({ error: 'Failed to remove activities from sprint' });
  }
});

// DELETE /api/sprints/:sprintId/activities/:activityId
router.delete('/:sprintId/activities/:activityId', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    await removeActivityFromSprint(req.params.sprintId, req.params.activityId, req.user.userId);
    return res.json({ success: true });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Remove sprint activity error:', err);
    res.status(500).json({ error: 'Failed to remove activity from sprint' });
  }
});

export default router;
