import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  listMentionCandidates,
  resolveMentionSourceContext,
} from '../services/mention-candidates.service.js';

const router = Router();

router.get('/mentions/candidates', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const sourceKind = typeof req.query.sourceKind === 'string' ? req.query.sourceKind : '';
    const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : '';
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind.toUpperCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;

    if (!sourceKind || !sourceId) {
      return res.status(400).json({ error: 'sourceKind and sourceId are required' });
    }
    if (kindRaw !== 'USER' && kindRaw !== 'ACTIVITY') {
      return res.status(400).json({ error: 'kind must be USER or ACTIVITY' });
    }

    const ctx = await resolveMentionSourceContext(sourceKind, sourceId);
    await assertWorkspaceReadable(userId, globalRole, ctx.workspaceId);
    if (!(await can(userId, globalRole, ctx.workspaceId, 'VIEW_ACTIVITIES'))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const result = await listMentionCandidates({
      actorUserId: userId,
      actorGlobalRole: globalRole,
      sourceKind,
      sourceId,
      kind: kindRaw,
      q,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return res.json(result);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Mention candidates error:', error);
    return res.status(500).json({ error: 'Failed to list mention candidates' });
  }
});

export default router;
