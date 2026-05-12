import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {
  authenticateToken,
  requireSystemAdmin,
  requireAdminReadOnlyOrSystemAdmin,
} from '../../../platform/auth/auth-middleware.js';
import {
  getCatalogForResponse,
  mergePolicyFromDb,
  validateNotificationPolicyPut,
} from '../notification-policy.service.js';

const router = Router();

/** GET /api/system/notification-policy — merged policy + catalog (ADMIN read-only, SYSTEM_ADMIN full). */
router.get('/', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (_req, res) => {
  try {
    const row = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { notificationPolicy: true },
    });
    const policy = mergePolicyFromDb(row?.notificationPolicy ?? null);
    res.json({
      success: true,
      policy,
      catalog: getCatalogForResponse(),
    });
  } catch (e) {
    console.error('[notification-policy] GET failed', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/** PUT /api/system/notification-policy — SYSTEM_ADMIN only; strict shape validation. */
router.put('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const parsed = validateNotificationPolicyPut(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, message: parsed.message });
    }
    await prisma.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: { notificationPolicy: parsed.policy as object },
    });
    res.json({ success: true, policy: parsed.policy, catalog: getCatalogForResponse() });
  } catch (e) {
    console.error('[notification-policy] PUT failed', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
