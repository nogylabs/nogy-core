import { Router } from 'express';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertArchiveActivities,
  assertArchiveWhiteboards,
  assertArchiveWikiPages,
  assertDeleteArchivedItems,
  assertRestoreArchivedItems,
  assertViewArchive,
} from '../../../platform/authz/archive-authz.js';
import {
  bulkArchiveActivities,
  bulkPurgeActivities,
  bulkRestoreActivities,
} from '../../activities/services/activity-archive.service.js';
import {
  bulkArchiveWikiPages,
  bulkPurgeWikiPages,
  bulkRestoreWikiPages,
} from '../../wiki/services/wiki-archive.service.js';
import {
  bulkArchiveWhiteboards,
  bulkPurgeWhiteboards,
  bulkRestoreWhiteboards,
} from '../../whiteboards/services/whiteboard-archive.service.js';
import {
  getArchiveCounts,
  listAllArchivedItems,
  listArchivedActivities,
  listArchivedWikiPages,
  listArchivedWhiteboards,
} from '../services/archive-list.service.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

function parseIds(body: unknown): string[] {
  if (!body || typeof body !== 'object') return [];
  const ids = (body as { ids?: unknown }).ids;
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => String(id)).filter(Boolean);
}

// GET /api/workspaces/:workspaceId/archive/counts
router.get('/:workspaceId/archive/counts', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertViewArchive(a.userId, a.globalRole, workspaceId);
    const counts = await getArchiveCounts(workspaceId);
    return res.json(counts);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive counts GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load archive counts' });
  }
});

// GET /api/workspaces/:workspaceId/archive/items
router.get('/:workspaceId/archive/items', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertViewArchive(a.userId, a.globalRole, workspaceId);
    const result = await listAllArchivedItems({
      workspaceId,
      limit: req.query.limit,
      offset: req.query.offset,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive items GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load archived items' });
  }
});

router.get('/:workspaceId/archive/activities', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertViewArchive(a.userId, a.globalRole, workspaceId);
    const result = await listArchivedActivities({
      workspaceId,
      limit: req.query.limit,
      offset: req.query.offset,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive activities GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load archived activities' });
  }
});

router.get('/:workspaceId/archive/wiki-pages', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertViewArchive(a.userId, a.globalRole, workspaceId);
    const result = await listArchivedWikiPages({
      workspaceId,
      limit: req.query.limit,
      offset: req.query.offset,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive wiki-pages GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load archived wiki pages' });
  }
});

router.get('/:workspaceId/archive/whiteboards', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertViewArchive(a.userId, a.globalRole, workspaceId);
    const result = await listArchivedWhiteboards({
      workspaceId,
      limit: req.query.limit,
      offset: req.query.offset,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive whiteboards GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load archived whiteboards' });
  }
});

router.post('/:workspaceId/archive/activities/bulk/archive', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertArchiveActivities(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkArchiveActivities({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive activities bulk archive', err);
    return res.status(500).json({ success: false, message: 'Bulk archive failed' });
  }
});

router.post('/:workspaceId/archive/activities/bulk/restore', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertRestoreArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkRestoreActivities({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive activities bulk restore', err);
    return res.status(500).json({ success: false, message: 'Bulk restore failed' });
  }
});

router.post('/:workspaceId/archive/activities/bulk/purge', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertDeleteArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkPurgeActivities({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive activities bulk purge', err);
    return res.status(500).json({ success: false, message: 'Bulk purge failed' });
  }
});

router.post('/:workspaceId/archive/wiki-pages/bulk/archive', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertArchiveWikiPages(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkArchiveWikiPages({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive wiki bulk archive', err);
    return res.status(500).json({ success: false, message: 'Bulk archive failed' });
  }
});

router.post('/:workspaceId/archive/wiki-pages/bulk/restore', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertRestoreArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkRestoreWikiPages({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive wiki bulk restore', err);
    return res.status(500).json({ success: false, message: 'Bulk restore failed' });
  }
});

router.post('/:workspaceId/archive/wiki-pages/bulk/purge', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertDeleteArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkPurgeWikiPages({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive wiki bulk purge', err);
    return res.status(500).json({ success: false, message: 'Bulk purge failed' });
  }
});

router.post('/:workspaceId/archive/whiteboards/bulk/archive', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertArchiveWhiteboards(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkArchiveWhiteboards({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive whiteboards bulk archive', err);
    return res.status(500).json({ success: false, message: 'Bulk archive failed' });
  }
});

router.post('/:workspaceId/archive/whiteboards/bulk/restore', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertRestoreArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkRestoreWhiteboards({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive whiteboards bulk restore', err);
    return res.status(500).json({ success: false, message: 'Bulk restore failed' });
  }
});

router.post('/:workspaceId/archive/whiteboards/bulk/purge', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const a = actor(req);
    await assertDeleteArchivedItems(a.userId, a.globalRole, workspaceId);
    const ids = parseIds(req.body);
    const result = await bulkPurgeWhiteboards({ ids, actorId: a.userId, workspaceId });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('archive whiteboards bulk purge', err);
    return res.status(500).json({ success: false, message: 'Bulk purge failed' });
  }
});

export default router;
