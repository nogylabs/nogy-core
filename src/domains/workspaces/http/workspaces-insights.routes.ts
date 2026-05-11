import { Router } from 'express';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getWorkspaceInsightsV1 } from '../services/workspace-insights.service.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

/** GET /api/workspaces/:id/insights — NG-016 Phase B */
router.get('/:id/insights', async (req: any, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    try {
      await assertWorkspaceReadable(userId, globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const payload = await getWorkspaceInsightsV1(id, new Date());
    res.json(payload);
  } catch (err: any) {
    if (err?.statusCode === 403 || err?.statusCode === 404) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    console.error('Workspace insights error:', err);
    res.status(500).json({ success: false, message: 'Failed to load workspace insights' });
  }
});

export default router;
