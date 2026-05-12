import { Router } from 'express';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertCan,
  assertWorkspaceReadable,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  customizeWorkspaceNotificationScheme,
  getWorkspaceNotificationSchemeView,
  putWorkspaceNotificationSchemeCustom,
  resetWorkspaceNotificationSchemeToDefaults,
} from '../../notifications/workspace-notification-scheme.service.js';

const router = Router();

function sendAuthzError(res: { status: (c: number) => { json: (b: unknown) => void } }, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function assertWorkspaceNotificationWritable(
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

// GET /api/workspaces/:id/notification-scheme
router.get('/:id/notification-scheme', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);
    const payload = await getWorkspaceNotificationSchemeView(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('notification-scheme GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load notification scheme' });
  }
});

// PUT /api/workspaces/:id/notification-scheme — only when workspace is already CUSTOM
router.put('/:id/notification-scheme', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceNotificationWritable(userId, globalRole, workspaceId);

    const current = await getWorkspaceNotificationSchemeView(workspaceId);
    if (current.mode !== 'CUSTOM') {
      return res.status(409).json({
        success: false,
        message: 'Workspace uses system defaults. Use POST …/customize before saving a custom matrix.',
      });
    }

    const body = req.body as { rows?: unknown };
    if (!Array.isArray(body?.rows)) {
      return res.status(400).json({ success: false, message: 'Body must include rows: array' });
    }

    const payload = await putWorkspaceNotificationSchemeCustom(workspaceId, body.rows);
    return res.json(payload);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Unknown')) {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (sendAuthzError(res, err)) return;
    console.error('notification-scheme PUT', err);
    return res.status(500).json({ success: false, message: 'Failed to save notification scheme' });
  }
});

// POST /api/workspaces/:id/notification-scheme/customize
router.post('/:id/notification-scheme/customize', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceNotificationWritable(userId, globalRole, workspaceId);

    const payload = await customizeWorkspaceNotificationScheme(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('notification-scheme customize', err);
    return res.status(500).json({ success: false, message: 'Failed to customize notification scheme' });
  }
});

// POST /api/workspaces/:id/notification-scheme/reset-to-defaults
router.post('/:id/notification-scheme/reset-to-defaults', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceNotificationWritable(userId, globalRole, workspaceId);

    await resetWorkspaceNotificationSchemeToDefaults(workspaceId);
    const payload = await getWorkspaceNotificationSchemeView(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('notification-scheme reset', err);
    return res.status(500).json({ success: false, message: 'Failed to reset notification scheme' });
  }
});

export default router;
