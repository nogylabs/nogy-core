import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { publishPlatformEvent } from '../../../platform/events/platform-event.service.js';
import {
  isTrackableViewEventType,
  VIEW_EVENT_SOURCE_MAP,
} from '../../../platform/events/platform-events.catalog.js';

const router = Router();

router.post('/track', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user?.userId as string | undefined;
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    const { eventType, workspaceId, dedupeKey, metadata } = req.body ?? {};
    if (!eventType || typeof eventType !== 'string') {
      return res.status(400).json({ success: false, error: 'eventType is required' });
    }
    if (!workspaceId || typeof workspaceId !== 'string') {
      return res.status(400).json({ success: false, error: 'workspaceId is required' });
    }
    if (!isTrackableViewEventType(eventType)) {
      return res.status(400).json({ success: false, error: 'eventType is not trackable' });
    }

    const source = VIEW_EVENT_SOURCE_MAP[eventType] ?? 'workspace.view';

    await prisma.$transaction(async (tx) => {
      await publishPlatformEvent(tx, {
        eventType,
        actorUserId: userId,
        workspaceId,
        sourceType: 'UI',
        source,
        dedupeKey: typeof dedupeKey === 'string' ? dedupeKey : null,
        metadata: metadata ?? {},
      });
    });

    return res.json({ success: true });
  } catch (error) {
    console.error('POST /api/platform-events/track', error);
    return res.status(500).json({ success: false, error: 'Failed to track event' });
  }
});

export default router;
