import { Router } from 'express';
import {
  authenticateToken,
  requireSessionJwt,
} from '../../../platform/auth/auth-middleware.js';
import {
  auditPatCreated,
  auditPatRevoked,
} from '../services/personal-access-token-audit.service.js';
import {
  createPersonalAccessToken,
  listPersonalAccessTokens,
  PatServiceError,
  revokePersonalAccessToken,
} from '../../../platform/auth/personal-access-token.service.js';
import prisma from '../../../platform/persistence/prisma.js';
import { emitPlatformPatCreated } from '../../../platform/events/platform-product-event-emitters.js';

const router = Router();

router.get('/me/tokens', authenticateToken, requireSessionJwt, async (req: any, res) => {
  try {
    const tokens = await listPersonalAccessTokens(req.user.userId);
    res.json({ success: true, tokens });
  } catch (error) {
    console.error('List PATs error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.post('/me/tokens', authenticateToken, requireSessionJwt, async (req: any, res) => {
  try {
    const { name, expiresAt } = req.body as { name?: string; expiresAt?: string | null };
    let expiry: Date | null = null;
    if (expiresAt) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ success: false, error: 'Invalid expiresAt' });
      }
      expiry = parsed;
    }

    const { token, record } = await createPersonalAccessToken(req.user.userId, name || '', expiry);
    await auditPatCreated(req.user.userId, record.id, record.name, expiry);
    try {
      await prisma.$transaction((tx) =>
        emitPlatformPatCreated(tx, { userId: req.user.userId, tokenId: record.id }),
      );
    } catch (eventError) {
      console.error('PAT created event failed', eventError);
    }

    res.status(201).json({
      success: true,
      token,
      pat: record,
      message: 'Copy this token now. It will not be shown again.',
    });
  } catch (error) {
    if (error instanceof PatServiceError) {
      return res.status(error.statusCode).json({ success: false, error: error.message });
    }
    console.error('Create PAT error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.delete('/me/tokens/:id', authenticateToken, requireSessionJwt, async (req: any, res) => {
  try {
    const { id } = req.params;
    const record = await revokePersonalAccessToken(req.user.userId, id);
    await auditPatRevoked(req.user.userId, record.id, record.name);
    res.json({ success: true, pat: record });
  } catch (error) {
    if (error instanceof PatServiceError) {
      return res.status(error.statusCode).json({ success: false, error: error.message });
    }
    console.error('Revoke PAT error:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
