import { Router } from 'express';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertWorkspaceReadable,
  can,
  getEffectiveWorkspaceRole,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';

const router = Router();

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

/** GET /api/workspaces/:id/capabilities — shell + settings UX (NG-089 / NG-090). */
router.get('/:id/capabilities', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);

    if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
      return res.json({
        canAccessWorkspaceSettings: true,
        canConfigureWorkspace: true,
        canManageBoards: true,
      });
    }

    const effective = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
    const canAccessWorkspaceSettings = effective !== 'NONE' && effective !== 'WORKSPACE_GUEST_IMPLICIT';

    const [canConfigureWorkspace, canManageBoards] = await Promise.all([
      can(userId, globalRole, workspaceId, 'CONFIGURE_WORKSPACE'),
      can(userId, globalRole, workspaceId, 'MANAGE_BOARDS'),
    ]);

    return res.json({
      canAccessWorkspaceSettings,
      canConfigureWorkspace,
      canManageBoards,
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('workspaces capabilities GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load workspace capabilities' });
  }
});

export default router;
