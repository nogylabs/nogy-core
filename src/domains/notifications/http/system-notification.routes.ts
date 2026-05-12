import { Router } from 'express';
import { randomUUID } from 'crypto';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { emitPendingDomainEvent } from '../domain-event.service.js';

const router = Router();

/** Synthetic pipeline check: enqueue a PENDING DomainEvent for the notification worker (SYSTEM_ADMIN only). */
router.post(
  '/test-dispatch',
  authenticateToken,
  requireSystemAdmin,
  async (req, res) => {
    try {
      const toEmail = (req.body as { toEmail?: unknown })?.toEmail;
      if (typeof toEmail !== 'string' || !toEmail.trim()) {
        return res.status(400).json({ success: false, error: 'toEmail is required' });
      }

      const user = (req as { user?: { userId: string } }).user;
      if (!user?.userId) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }

      const integrationEventId = randomUUID();
      const domainEvent = await prisma.$transaction((tx) =>
        emitPendingDomainEvent(tx, {
          type: 'NOTIFICATION_PIPELINE_TEST',
          integrationEventId,
          payload: { toEmail: toEmail.trim() },
          actorUserId: user.userId,
        }),
      );

      return res.json({
        success: true,
        domainEventId: domainEvent.id,
        integrationEventId,
      });
    } catch (error) {
      console.error('[system-notification] test-dispatch failed:', error);
      return res.status(500).json({ success: false, error: 'Failed to enqueue test domain event' });
    }
  },
);

export default router;
