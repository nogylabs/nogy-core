import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import type { WikiActor } from '../wiki-authz.js';
import { searchWikiPages } from '../services/wiki-search.service.js';

const router = Router();

function actor(req: any): WikiActor {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

router.get('/search', authenticateToken, async (req, res) => {
  try {
    const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : '';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    const items = await searchWikiPages({
      workspaceId,
      q,
      actor: actor(req),
    });
    return res.json({ items });
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Wiki search error:', error);
    return res.status(500).json({ error: 'Wiki search failed' });
  }
});

export default router;
