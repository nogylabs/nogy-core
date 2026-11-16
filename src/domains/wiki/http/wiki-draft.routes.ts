import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertWikiEdit, assertWikiView } from '../wiki-authz.js';
import { getWikiDraftClientConfig, isWikiDraftLifecycleEnabled } from '../wiki-draft-config.js';
import {
  discardSharedDraft,
  ensureSharedDraft,
  getSharedDraft,
  publishSharedDraft,
  updateSharedDraft,
} from '../services/wiki-draft.service.js';
import {
  WikiLeaseError,
  acquireEditLease,
  getEditLease,
  releaseEditLease,
  renewEditLease,
  requestEditHandoff,
  resolveEditHandoff,
} from '../services/wiki-edit-lease.service.js';
import {
  WikiValidationError,
  WikiVersionConflictError,
  getWorkspaceIdForPage,
} from '../services/wiki-page.service.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function handleError(res: any, error: unknown) {
  if (error instanceof WorkspaceAuthzError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  if (error instanceof WikiVersionConflictError) {
    return res.status(409).json({ error: error.message, code: error.code || 'VERSION_CONFLICT' });
  }
  if (error instanceof WikiLeaseError) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code });
  }
  if (error instanceof WikiValidationError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error('wiki draft route error:', error);
  return res.status(500).json({ error: 'Wiki draft request failed' });
}

async function requireWorkspace(pageId: string) {
  const ws = await getWorkspaceIdForPage(pageId);
  if (!ws) throw new WikiValidationError('Page not found', 404);
  return ws;
}

function lifecycleGuard(res: any) {
  if (!isWikiDraftLifecycleEnabled()) {
    res.status(503).json({ error: 'Wiki draft lifecycle disabled', code: 'LIFECYCLE_DISABLED' });
    return false;
  }
  return true;
}

router.get('/client-config', authenticateToken, async (_req, res) => {
  return res.json({ timings: getWikiDraftClientConfig(), enabled: isWikiDraftLifecycleEnabled() });
});

router.get('/pages/:id/draft', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const ensure = req.query.ensure === '1' || req.query.ensure === 'true';
    const draft = ensure
      ? await ensureSharedDraft({ pageId: req.params.id, userId: a.userId })
      : await getSharedDraft(req.params.id);
    if (!draft) return res.status(404).json({ error: 'No active draft', code: 'NO_DRAFT' });
    return res.json({ draft });
  } catch (error) {
    return handleError(res, error);
  }
});

router.put('/pages/:id/draft', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    if (!Number.isInteger(expectedDraftVersion) || !sessionId || !Number.isInteger(fencingToken)) {
      throw new WikiValidationError('expectedDraftVersion, sessionId, fencingToken required');
    }
    const result = await updateSharedDraft({
      pageId: req.params.id,
      userId: a.userId,
      contentMarkdown: String(req.body?.contentMarkdown ?? ''),
      expectedDraftVersion,
      sessionId,
      fencingToken,
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
    });
    if ('noop' in result && result.noop) {
      return res.status(204).end();
    }
    return res.json({ draft: result });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/publish', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const expectedPublishedVersion = Number(req.body?.expectedPublishedVersion);
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    if (
      !Number.isInteger(expectedPublishedVersion) ||
      !Number.isInteger(expectedDraftVersion) ||
      !sessionId ||
      !Number.isInteger(fencingToken)
    ) {
      throw new WikiValidationError(
        'expectedPublishedVersion, expectedDraftVersion, sessionId, fencingToken required'
      );
    }
    const published = await publishSharedDraft({
      pageId: req.params.id,
      userId: a.userId,
      expectedPublishedVersion,
      expectedDraftVersion,
      sessionId,
      fencingToken,
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
    });
    return res.json({ published });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/draft/discard', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    if (!sessionId || !Number.isInteger(fencingToken)) {
      throw new WikiValidationError('sessionId and fencingToken required');
    }
    await discardSharedDraft({
      pageId: req.params.id,
      userId: a.userId,
      sessionId,
      fencingToken,
    });
    return res.status(204).end();
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/pages/:id/edit-lease', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiView(a, workspaceId);
    const lease = await getEditLease(req.params.id, a.userId);
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/edit-lease/acquire', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const lease = await acquireEditLease({
      pageId: req.params.id,
      userId: a.userId,
      sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined,
    });
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/edit-lease/renew', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    if (!sessionId || !Number.isInteger(fencingToken)) {
      throw new WikiValidationError('sessionId and fencingToken required');
    }
    const lease = await renewEditLease({
      pageId: req.params.id,
      userId: a.userId,
      sessionId,
      fencingToken,
    });
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/edit-lease/release', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    if (!sessionId || !Number.isInteger(fencingToken)) {
      throw new WikiValidationError('sessionId and fencingToken required');
    }
    const lease = await releaseEditLease({
      pageId: req.params.id,
      userId: a.userId,
      sessionId,
      fencingToken,
    });
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/edit-lease/request', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const lease = await requestEditHandoff({ pageId: req.params.id, requesterUserId: a.userId });
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/edit-lease/handoff', authenticateToken, async (req, res) => {
  try {
    if (!lifecycleGuard(res)) return;
    const a = actor(req);
    const workspaceId = await requireWorkspace(req.params.id);
    await assertWikiEdit(a, workspaceId);
    const sessionId = String(req.body?.sessionId || '');
    const fencingToken = Number(req.body?.fencingToken);
    const accept = Boolean(req.body?.accept);
    if (!sessionId || !Number.isInteger(fencingToken)) {
      throw new WikiValidationError('sessionId and fencingToken required');
    }
    const lease = await resolveEditHandoff({
      pageId: req.params.id,
      holderUserId: a.userId,
      sessionId,
      fencingToken,
      accept,
      requestId: typeof req.body?.requestId === 'string' ? req.body.requestId : undefined,
    });
    return res.json({ lease });
  } catch (error) {
    return handleError(res, error);
  }
});

export default router;
