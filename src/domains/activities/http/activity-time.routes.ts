import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertCanEditWorklog, assertCanManageWorklogAuthor } from '../services/time-tracking/time-tracking-auth.js';
import { getTimeSummary } from '../services/time-tracking/spent-aggregate.service.js';
import {
  TimeEntryError,
  confirmSessionSuggestions,
  createManualWorklogs,
  listWorklogs,
  softDeleteWorklog,
  updateWorklog,
} from '../services/time-tracking/time-entry.service.js';
import { EstimateError, patchActivityEstimate } from '../services/time-tracking/estimate-rollup.service.js';
import { computePendingSuggestions } from '../services/time-tracking/time-suggestion.service.js';
import {
  SoftDeleteError,
  restoreSoftDeletedActivity,
  softDeleteActivity,
} from '../services/time-tracking/activity-soft-delete.service.js';
import {
  MyTimeQueryError,
  queryMyTime,
} from '../services/time-tracking/my-time-query.service.js';

const router = Router();

function actor(req: any): { userId: string; globalRole?: string } {
  return { userId: req.user.userId, globalRole: req.user.globalRole };
}

async function loadActivityOr404(id: string) {
  const activity = await prisma.activity.findUnique({
    where: { id },
    select: {
      id: true,
      workspaceId: true,
      assigneeId: true,
      trackingMode: true,
      deletedAt: true,
    },
  });
  if (!activity || activity.deletedAt) {
    const err: any = new Error('Activity not found');
    err.statusCode = 404;
    throw err;
  }
  return activity;
}

function mapErr(res: any, error: any) {
  const status = error?.statusCode || (error instanceof WorkspaceAuthzError ? error.statusCode : 500);
  if (status >= 400 && status < 600) {
    return res.status(status).json({ error: error.message || 'Request failed' });
  }
  console.error(error);
  return res.status(500).json({ error: 'Internal server error' });
}

router.get('/my-time', authenticateToken, async (req, res) => {
  try {
    const { userId, globalRole } = actor(req);
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const workspaceId =
      typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
        ? req.query.workspaceId.trim()
        : null;
    if (!from || !to) {
      return res.status(400).json({ error: 'from and to query params are required (YYYY-MM-DD)' });
    }
    const data = await queryMyTime({
      actorUserId: userId,
      globalRole,
      from,
      to,
      workspaceId,
    });
    res.json({ success: true, ...data });
  } catch (e) {
    if (e instanceof MyTimeQueryError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.get('/:id/time-summary', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const summary = await getTimeSummary(activity.id);
    res.json({ success: true, summary });
  } catch (e) {
    mapErr(res, e);
  }
});

router.get('/:id/sessions/pending-suggestions', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const pending = await computePendingSuggestions(activity.id);
    res.json({ success: true, ...pending });
  } catch (e) {
    mapErr(res, e);
  }
});

router.patch('/:id/estimate', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const updated = await patchActivityEstimate({
      activityId: activity.id,
      estimateMode: req.body?.estimateMode,
      estimateMinutes: req.body?.estimateMinutes,
    });
    res.json({ success: true, estimate: updated });
  } catch (e) {
    if (e instanceof EstimateError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.patch('/:id/tracking-mode', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const mode = req.body?.trackingMode;
    if (!['AUTOMATIC', 'MANUAL_ONLY', 'ROLLUP_ONLY'].includes(mode)) {
      return res.status(400).json({ error: 'trackingMode must be AUTOMATIC, MANUAL_ONLY, or ROLLUP_ONLY' });
    }
    const updated = await prisma.activity.update({
      where: { id: activity.id },
      data: { trackingMode: mode },
      select: { trackingMode: true },
    });
    res.json({ success: true, trackingMode: updated.trackingMode });
  } catch (e) {
    mapErr(res, e);
  }
});

router.get('/:id/worklogs', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const limit = Number(req.query.limit || 3);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const page = await listWorklogs({ activityId: activity.id, limit, cursor });
    res.json({ success: true, ...page });
  } catch (e) {
    mapErr(res, e);
  }
});

router.post('/:id/worklogs', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const authorUserId = req.body?.authorUserId || userId;
    await assertCanManageWorklogAuthor({
      actorId: userId,
      globalRole,
      workspaceId: activity.workspaceId,
      authorUserId,
    });
    const entries = await createManualWorklogs({
      activityId: activity.id,
      authorUserId,
      actorUserId: userId,
      description: req.body?.description ?? null,
      days: Array.isArray(req.body?.days) ? req.body.days : [],
    });
    res.status(201).json({ success: true, entries });
  } catch (e) {
    if (e instanceof TimeEntryError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.patch('/:id/worklogs/:entryId', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const existing = await prisma.timeEntry.findFirst({
      where: { id: req.params.entryId, activityId: activity.id, deletedAt: null },
    });
    if (!existing) return res.status(404).json({ error: 'Worklog not found' });
    await assertCanEditWorklog({
      actorId: userId,
      globalRole,
      workspaceId: activity.workspaceId,
      authorUserId: existing.authorUserId,
    });
    const updated = await updateWorklog({
      entryId: existing.id,
      activityId: activity.id,
      minutes: req.body?.minutes,
      description: req.body?.description,
      startMinute: req.body?.startMinute === undefined ? undefined : req.body.startMinute,
      expectedVersion: Number(req.body?.version),
    });
    res.json({ success: true, entry: updated });
  } catch (e) {
    if (e instanceof TimeEntryError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.delete('/:id/worklogs/:entryId', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const existing = await prisma.timeEntry.findFirst({
      where: { id: req.params.entryId, activityId: activity.id, deletedAt: null },
    });
    if (!existing) return res.status(404).json({ error: 'Worklog not found' });
    await assertCanEditWorklog({
      actorId: userId,
      globalRole,
      workspaceId: activity.workspaceId,
      authorUserId: existing.authorUserId,
    });
    const updated = await softDeleteWorklog({
      entryId: existing.id,
      activityId: activity.id,
      expectedVersion: Number(req.body?.version ?? req.query.version),
    });
    res.json({ success: true, entry: updated });
  } catch (e) {
    if (e instanceof TimeEntryError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.post('/:id/soft-delete', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    await softDeleteActivity({ activityId: activity.id, actorId: userId });
    res.json({ success: true });
  } catch (e) {
    if (e instanceof SoftDeleteError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.post('/:id/soft-restore', authenticateToken, async (req, res) => {
  try {
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.id },
      select: { id: true, workspaceId: true, deletedAt: true },
    });
    if (!activity) return res.status(404).json({ error: 'Activity not found' });
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    await restoreSoftDeletedActivity({ activityId: activity.id });
    res.json({ success: true });
  } catch (e) {
    if (e instanceof SoftDeleteError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

router.post('/:id/sessions/confirm', authenticateToken, async (req, res) => {
  try {
    const activity = await loadActivityOr404(req.params.id);
    const { userId, globalRole } = actor(req);
    await assertWorkspaceReadable(userId, globalRole, activity.workspaceId);
    const authorUserId = req.body?.authorUserId || activity.assigneeId || userId;
    await assertCanManageWorklogAuthor({
      actorId: userId,
      globalRole,
      workspaceId: activity.workspaceId,
      authorUserId,
    });
    const keepSessionOpen = Boolean(req.body?.keepSessionOpen);
    const checkpointThrough = req.body?.checkpointThrough
      ? new Date(req.body.checkpointThrough)
      : new Date();
    const result = await confirmSessionSuggestions({
      activityId: activity.id,
      actorUserId: userId,
      authorUserId,
      sessionId: req.body?.sessionId ?? null,
      days: Array.isArray(req.body?.days) ? req.body.days : [],
      checkpointThrough,
      keepSessionOpen,
    });
    res.json({ success: true, ...result });
  } catch (e) {
    if (e instanceof TimeEntryError) return res.status(e.statusCode).json({ error: e.message });
    mapErr(res, e);
  }
});

export default router;
