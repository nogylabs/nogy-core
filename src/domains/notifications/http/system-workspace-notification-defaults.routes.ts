import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {
  authenticateToken,
  requireSystemAdmin,
  requireAdminReadOnlyOrSystemAdmin,
} from '../../../platform/auth/auth-middleware.js';
import {
  mergeWorkspaceNotificationDefaultsFromDb,
  validateWorkspaceNotificationDefaultsPut,
} from '../workspace-notification-defaults.service.js';

const router = Router();

/** GET /api/system/workspace-notification-defaults */
router.get('/', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (_req, res) => {
  try {
    const row = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { workspaceNotificationDefaults: true },
    });
    const defaults = mergeWorkspaceNotificationDefaultsFromDb(row?.workspaceNotificationDefaults ?? null);
    res.json({ success: true, defaults });
  } catch (e) {
    console.error('[workspace-notification-defaults] GET failed', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/** PUT /api/system/workspace-notification-defaults — SYSTEM_ADMIN only */
router.put('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const parsed = validateWorkspaceNotificationDefaultsPut(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, message: parsed.message });
    }
    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: { workspaceNotificationDefaults: parsed.value as object },
    });
    res.json({ success: true, defaults: parsed.value });
  } catch (e) {
    console.error('[workspace-notification-defaults] PUT failed', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
