import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertArchiveActivities, assertDeleteArchivedItems, assertRestoreArchivedItems } from '../../../platform/authz/archive-authz.js';
import {
  archiveActivity,
  ActivityArchiveError,
  bulkArchiveActivities,
  bulkPurgeActivities,
  bulkRestoreActivities,
  purgeArchivedActivity,
  restoreActivity,
} from '../services/activity-archive.service.js';
import { getActivityArchiveImpact } from '../services/activity-archive-impact.service.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ error: err.message });
    return true;
  }
  return false;
}

function handleArchiveError(res: any, err: unknown): boolean {
  if (err instanceof ActivityArchiveError) {
    res.status(err.statusCode).json({ error: err.message });
    return true;
  }
  return false;
}

async function workspaceIdForActivity(activityId: string): Promise<string | null> {
  const row = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { workspaceId: true },
  });
  return row?.workspaceId ?? null;
}

function parseIds(body: unknown): string[] {
  if (!body || typeof body !== 'object') return [];
  const ids = (body as { ids?: unknown }).ids;
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => String(id)).filter(Boolean);
}

function parseIdsQuery(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// GET /api/activities/archive-impact?ids=…&workspaceId=…
router.get('/archive-impact', authenticateToken, async (req, res) => {
  try {
    const ids = parseIdsQuery(req.query.ids);
    const workspaceId =
      typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
    if (ids.length === 0) {
      return res.status(400).json({ error: 'ids query parameter is required' });
    }
    if (workspaceId) {
      await assertArchiveActivities(actor(req).userId, actor(req).globalRole, workspaceId);
    } else {
      const wsSet = new Set<string>();
      for (const id of ids) {
        const ws = await workspaceIdForActivity(id);
        if (ws) wsSet.add(ws);
      }
      for (const ws of wsSet) {
        await assertArchiveActivities(actor(req).userId, actor(req).globalRole, ws);
      }
    }
    const impact = await getActivityArchiveImpact({ ids, workspaceId });
    return res.json(impact);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activities archive-impact', err);
    return res.status(500).json({ error: 'Failed to load archive impact' });
  }
});

// POST /api/activities/bulk/archive — before /:id routes
router.post('/bulk/archive', authenticateToken, async (req, res) => {
  try {
    const ids = parseIds(req.body);
    const workspaceId = typeof (req.body as any)?.workspaceId === 'string' ? (req.body as any).workspaceId : undefined;
    if (workspaceId) {
      await assertArchiveActivities(actor(req).userId, actor(req).globalRole, workspaceId);
    } else {
      const wsSet = new Set<string>();
      for (const id of ids) {
        const ws = await workspaceIdForActivity(id);
        if (ws) wsSet.add(ws);
      }
      for (const ws of wsSet) {
        await assertArchiveActivities(actor(req).userId, actor(req).globalRole, ws);
      }
    }
    const includeChildren = (req.body as any)?.includeChildren !== false;
    const result = await bulkArchiveActivities({
      ids,
      actorId: actor(req).userId,
      workspaceId,
      includeChildren,
    });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activities bulk archive', err);
    return res.status(500).json({ error: 'Bulk archive failed' });
  }
});

router.post('/bulk/restore', authenticateToken, async (req, res) => {
  try {
    const ids = parseIds(req.body);
    const workspaceId = typeof (req.body as any)?.workspaceId === 'string' ? (req.body as any).workspaceId : undefined;
    if (workspaceId) {
      await assertRestoreArchivedItems(actor(req).userId, actor(req).globalRole, workspaceId);
    } else {
      const wsSet = new Set<string>();
      for (const id of ids) {
        const ws = await workspaceIdForActivity(id);
        if (ws) wsSet.add(ws);
      }
      for (const ws of wsSet) {
        await assertRestoreArchivedItems(actor(req).userId, actor(req).globalRole, ws);
      }
    }
    const result = await bulkRestoreActivities({ ids, actorId: actor(req).userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activities bulk restore', err);
    return res.status(500).json({ error: 'Bulk restore failed' });
  }
});

router.post('/bulk/purge', authenticateToken, async (req, res) => {
  try {
    const ids = parseIds(req.body);
    const workspaceId = typeof (req.body as any)?.workspaceId === 'string' ? (req.body as any).workspaceId : undefined;
    if (workspaceId) {
      await assertDeleteArchivedItems(actor(req).userId, actor(req).globalRole, workspaceId);
    } else {
      const wsSet = new Set<string>();
      for (const id of ids) {
        const ws = await workspaceIdForActivity(id);
        if (ws) wsSet.add(ws);
      }
      for (const ws of wsSet) {
        await assertDeleteArchivedItems(actor(req).userId, actor(req).globalRole, ws);
      }
    }
    const result = await bulkPurgeActivities({ ids, actorId: actor(req).userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activities bulk purge', err);
    return res.status(500).json({ error: 'Bulk purge failed' });
  }
});

router.post('/:id/archive', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const ws = await workspaceIdForActivity(id);
    if (!ws) return res.status(404).json({ error: 'Activity not found' });
    await assertArchiveActivities(actor(req).userId, actor(req).globalRole, ws);
    const includeChildren = (req.body as any)?.includeChildren !== false;
    await archiveActivity({ activityId: id, actorId: actor(req).userId, includeChildren });
    return res.json({ ok: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activity archive', err);
    return res.status(500).json({ error: 'Failed to archive activity' });
  }
});

router.post('/:id/restore', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const ws = await workspaceIdForActivity(id);
    if (!ws) return res.status(404).json({ error: 'Activity not found' });
    await assertRestoreArchivedItems(actor(req).userId, actor(req).globalRole, ws);
    await restoreActivity({ activityId: id, actorId: actor(req).userId });
    return res.json({ ok: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleArchiveError(res, err)) return;
    console.error('activity restore', err);
    return res.status(500).json({ error: 'Failed to restore activity' });
  }
});

export default router;
