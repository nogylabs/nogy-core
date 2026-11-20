import { Router } from 'express';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertCan,
  assertWorkspaceReadable,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  EstimationDefaultsError,
  customizeWorkspaceEstimationDefaults,
  getWorkspaceEstimationDefaultsView,
  putWorkspaceEstimationDefaults,
  resetWorkspaceEstimationDefaults,
} from '../services/estimation-defaults.service.js';

const router = Router();

function sendAuthzError(res: { status: (c: number) => { json: (b: unknown) => void } }, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  if (err instanceof EstimationDefaultsError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function assertEstimationWritable(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string,
): Promise<void> {
  await assertWorkspaceReadable(userId, globalRole, workspaceId);
  if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
    await assertCan(userId, globalRole, workspaceId, 'CONFIGURE_WORKSPACE');
  }
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { lifecycleStatus: true },
  });
  if (ws?.lifecycleStatus === 'ARCHIVED' && !isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
    throw new WorkspaceAuthzError('Workspace is archived', 403);
  }
}

router.get('/:id/estimation-defaults', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    const payload = await getWorkspaceEstimationDefaultsView(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('estimation-defaults GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load estimation defaults' });
  }
});

router.post('/:id/estimation-defaults/customize', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    await assertEstimationWritable(req.user.userId, req.user.globalRole, workspaceId);
    const payload = await customizeWorkspaceEstimationDefaults(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('estimation-defaults customize', err);
    return res.status(500).json({ success: false, message: 'Failed to customize estimation defaults' });
  }
});

router.put('/:id/estimation-defaults', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    await assertEstimationWritable(req.user.userId, req.user.globalRole, workspaceId);
    const rows = (req.body as { rows?: unknown })?.rows;
    if (!Array.isArray(rows)) {
      return res.status(400).json({ success: false, message: 'Body must include rows: array' });
    }
    const payload = await putWorkspaceEstimationDefaults(workspaceId, rows as any);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('estimation-defaults PUT', err);
    return res.status(500).json({ success: false, message: 'Failed to save estimation defaults' });
  }
});

router.post('/:id/estimation-defaults/reset-to-defaults', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    await assertEstimationWritable(req.user.userId, req.user.globalRole, workspaceId);
    const payload = await resetWorkspaceEstimationDefaults(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('estimation-defaults reset', err);
    return res.status(500).json({ success: false, message: 'Failed to reset estimation defaults' });
  }
});

export default router;
