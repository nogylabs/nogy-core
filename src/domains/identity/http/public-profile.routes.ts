import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../user-avatar-enrichment.service.js';
import { isAnonymizedUser } from '../user-lite.dto.js';

const router = Router();

/**
 * NG-788-P2 — authorised read-only public peer profile.
 * Allowlist only: id, fullName, avatarUrl. Never admin account fields.
 */
router.get('/users/:userId/public-profile', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!userId) {
      return res.status(404).json({ error: 'Not found' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        lifecycleStatus: true,
      },
    });

    if (!user || user.lifecycleStatus !== 'ACTIVE' || isAnonymizedUser(user)) {
      return res.status(404).json({ error: 'Not found' });
    }

    const avatarByUserId = await loadAvatarMetaByUserIds([user.id]);
    const lite = toUserLiteDto(
      {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        lifecycleStatus: user.lifecycleStatus,
      },
      avatarByUserId,
    );

    return res.json({
      id: lite.id,
      fullName: lite.fullName,
      avatarUrl: lite.avatarUrl,
      avatarFileId: lite.avatarFileId,
    });
  } catch (error) {
    console.error('Public profile error:', error);
    return res.status(500).json({ error: 'Failed to load profile' });
  }
});

export default router;
