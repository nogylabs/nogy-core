import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

type FavoriteTargetTypeMvp0 = 'WORKSPACE' | 'SAVED_FILTER';

function isMvp0TargetType(value: unknown): value is FavoriteTargetTypeMvp0 {
  return value === 'WORKSPACE' || value === 'SAVED_FILTER';
}

function isAllUsersVisibility(v: unknown): boolean {
  return v === 'ALL_USERS';
}

function canReadSavedFilter({
  userId,
  visibility,
  ownerUserId,
  sharedWithUserIds,
}: {
  userId: string;
  visibility: unknown;
  ownerUserId: string;
  sharedWithUserIds: string[];
}) {
  if (ownerUserId === userId) return true;
  if (isAllUsersVisibility(visibility)) return true;
  if (sharedWithUserIds.includes(userId)) return true;
  return false;
}

async function hydrateWorkspaceCards(workspaceIds: string[]) {
  if (!workspaceIds.length) return new Map<string, any>();
  const rows = await prisma.workspace.findMany({
    where: { id: { in: workspaceIds } },
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
      path: true,
      description: true,
      updatedAt: true,
      _count: { select: { activities: true, memberships: true } },
    },
  });
  return new Map(rows.map((w) => [w.id, w]));
}

async function hydrateSavedFilterCards(savedFilterIds: string[], userId: string) {
  if (!savedFilterIds.length) return new Map<string, any>();
  const rows = await prisma.savedFilter.findMany({
    where: { id: { in: savedFilterIds } },
    select: {
      id: true,
      ownerUserId: true,
      name: true,
      description: true,
      visibility: true,
      canonicalUrl: true,
      updatedAt: true,
      shares: { select: { sharedWithUserId: true } },
    },
  });

  const allowed = rows.filter((sf) =>
    canReadSavedFilter({
      userId,
      visibility: sf.visibility,
      ownerUserId: sf.ownerUserId,
      sharedWithUserIds: sf.shares.map((s) => s.sharedWithUserId),
    }),
  );

  return new Map(
    allowed.map((sf) => [
      sf.id,
      {
        id: sf.id,
        ownerUserId: sf.ownerUserId,
        name: sf.name,
        description: sf.description,
        visibility: sf.visibility,
        canonicalUrl: sf.canonicalUrl,
        updatedAt: sf.updatedAt,
      },
    ]),
  );
}

// GET /api/favorites
// MVP0: returns only WORKSPACE and SAVED_FILTER favorites, ordered by createdAt desc.
// Orphan favorites (missing/deleted targets) are excluded from results.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;

    const favorites = await prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        targetType: true,
        targetId: true,
        createdAt: true,
      },
    });

    const workspaceIds = favorites
      .filter((f) => f.targetType === 'WORKSPACE')
      .map((f) => f.targetId);
    const savedFilterIds = favorites
      .filter((f) => f.targetType === 'SAVED_FILTER')
      .map((f) => f.targetId);

    const [workspaceById, savedFilterById] = await Promise.all([
      hydrateWorkspaceCards(workspaceIds),
      hydrateSavedFilterCards(savedFilterIds, userId),
    ]);

    const items = favorites
      .map((f) => {
        if (f.targetType === 'WORKSPACE') {
          const w = workspaceById.get(f.targetId);
          if (!w) return null;
          return {
            id: f.id,
            targetType: 'WORKSPACE' as const,
            targetId: f.targetId,
            createdAt: f.createdAt,
            cardType: 'WORKSPACE' as const,
            card: w,
          };
        }
        if (f.targetType === 'SAVED_FILTER') {
          const sf = savedFilterById.get(f.targetId);
          if (!sf) return null;
          return {
            id: f.id,
            targetType: 'SAVED_FILTER' as const,
            targetId: f.targetId,
            createdAt: f.createdAt,
            cardType: 'SAVED_FILTER' as const,
            card: sf,
          };
        }
        return null;
      })
      .filter(Boolean);

    return res.json({
      items,
    });
  } catch (error) {
    console.error('List favorites error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/favorites
// Body: { targetType, targetId }
router.post('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const { targetType, targetId } = req.body as { targetType?: unknown; targetId?: unknown };

    if (!isMvp0TargetType(targetType)) {
      return res.status(400).json({
        success: false,
        error: 'Unsupported targetType (MVP0 supports WORKSPACE and SAVED_FILTER only)',
      });
    }

    if (typeof targetId !== 'string' || !targetId.trim()) {
      return res.status(400).json({ success: false, error: 'targetId is required' });
    }

    // Validate target exists + user can read it.
    if (targetType === 'WORKSPACE') {
      const exists = await prisma.workspace.findUnique({ where: { id: targetId }, select: { id: true } });
      if (!exists) return res.status(404).json({ success: false, error: 'Workspace not found' });
    } else if (targetType === 'SAVED_FILTER') {
      const sf = await prisma.savedFilter.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          ownerUserId: true,
          visibility: true,
          shares: { select: { sharedWithUserId: true } },
        },
      });
      if (!sf) return res.status(404).json({ success: false, error: 'Saved filter not found' });
      const allowed = canReadSavedFilter({
        userId,
        visibility: sf.visibility,
        ownerUserId: sf.ownerUserId,
        sharedWithUserIds: sf.shares.map((s) => s.sharedWithUserId),
      });
      if (!allowed) return res.status(403).json({ success: false, error: 'Not allowed to favorite this saved filter' });
    }

    const favorite = await prisma.favorite.upsert({
      where: {
        userId_targetType_targetId: { userId, targetType: targetType as any, targetId },
      },
      create: {
        userId,
        targetType: targetType as any,
        targetId,
      },
      update: {},
      select: { id: true, createdAt: true, targetType: true, targetId: true },
    });

    return res.status(201).json({
      id: favorite.id,
      targetType: favorite.targetType,
      targetId: favorite.targetId,
      createdAt: favorite.createdAt,
    });
  } catch (error) {
    console.error('Create favorite error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// DELETE /api/favorites/:targetType/:targetId
router.delete('/:targetType/:targetId', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const { targetType, targetId } = req.params as { targetType: string; targetId: string };

    if (!isMvp0TargetType(targetType)) {
      return res.status(400).json({
        success: false,
        error: 'Unsupported targetType (MVP0 supports WORKSPACE and SAVED_FILTER only)',
      });
    }

    await prisma.favorite.deleteMany({
      where: { userId, targetType: targetType as any, targetId },
    });

    return res.status(204).send();
  } catch (error) {
    console.error('Delete favorite error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;

