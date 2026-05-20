import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  SprintServiceError,
  addActivitiesToSprint,
  getBoardWorkspaceIdFromSprint,
  listSprintActivities,
  removeActivitiesBulk,
  removeActivityFromSprint,
  startSprint,
  updateSprint,
} from '../shared/sprints.service.js';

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

// POST /api/sprints/:sprintId/start
router.post('/:sprintId/start', authenticateToken, async (req: any, res) => {
  try {
    const gate = await assertSprintReadable(req, req.params.sprintId);
    if (!gate.ok) return res.status(gate.status).json(gate.body);

    const sprint = await startSprint(req.params.sprintId, {
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
    });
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

    const items = await listSprintActivities(req.params.sprintId);
    return res.json({ items });
  } catch (err) {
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

    const items = await addActivitiesToSprint(req.params.sprintId, activityIds);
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
    await removeActivitiesBulk(req.params.sprintId, activityIds);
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

    await removeActivityFromSprint(req.params.sprintId, req.params.activityId);
    return res.json({ success: true });
  } catch (err) {
    if (sendSprintError(res, err)) return;
    console.error('Remove sprint activity error:', err);
    res.status(500).json({ error: 'Failed to remove activity from sprint' });
  }
});

export default router;
