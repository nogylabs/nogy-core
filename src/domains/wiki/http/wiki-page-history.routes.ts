import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertWikiView } from '../wiki-authz.js';
import { getWorkspaceIdForPage } from '../services/wiki-page.service.js';
import { getWikiPageHistory } from '../services/wiki-page-history.service.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

router.get('/pages/:pageId/history', authenticateToken, async (req, res) => {
  try {
    const { pageId } = req.params;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 10;
    const a = actor(req);

    const workspaceId = await getWorkspaceIdForPage(pageId);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Wiki page not found' });
    }

    await assertWikiView(a, workspaceId);

    const page = await getWikiPageHistory({
      wikiPageId: pageId,
      cursor,
      limit: Number.isFinite(limit) ? limit : 10,
    });

    return res.json(page);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('List wiki page history error:', error);
    return res.status(500).json({ error: 'Failed to fetch history' });
  }
});

export default router;
