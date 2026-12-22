import { boardPath, whiteboardPath, workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { can, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';

const router = Router();

type FavoriteTargetTypeMvp0 = 'WORKSPACE' | 'SAVED_FILTER' | 'BOARD' | 'WHITEBOARD';

function isMvp0TargetType(value: unknown): value is FavoriteTargetTypeMvp0 {
  return (
    value === 'WORKSPACE' ||
    value === 'SAVED_FILTER' ||
    value === 'BOARD' ||
    value === 'WHITEBOARD'
  );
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
  return new Map(rows.map((w) => [w.id, { ...w, canonicalPath: workspaceScreenPath(w.slug) }]));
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

async function hydrateBoardCards(boardIds: string[], discoverableWorkspaceIds: Set<string>) {
  if (!boardIds.length) return new Map<string, any>();
  const rows = await prisma.board.findMany({
    where: { id: { in: boardIds }, archived: false },
    select: {
      id: true,
      routeCode: true,
      name: true,
      type: true,
      workspaceId: true,
      updatedAt: true,
      workspace: { select: { name: true, slug: true } },
    },
  });
  const map = new Map<string, any>();
  for (const b of rows) {
    if (!discoverableWorkspaceIds.has(b.workspaceId)) continue;
    map.set(b.id, {
      canonicalPath: boardPath(b.workspace.slug, b.name, b.routeCode),
      id: b.id,
      name: b.name,
      type: b.type,
      workspaceId: b.workspaceId,
      updatedAt: b.updatedAt,
      workspace: b.workspace,
    });
  }
  return map;
}

async function hydrateWhiteboardCards(whiteboardIds: string[], discoverableWorkspaceIds: Set<string>) {
  if (!whiteboardIds.length) return new Map<string, any>();
  const rows = await prisma.whiteboard.findMany({
    where: { id: { in: whiteboardIds }, archivedAt: null },
    select: {
      id: true,
      routeCode: true,
      title: true,
      description: true,
      workspaceId: true,
      updatedAt: true,
      documentJson: true,
      workspace: { select: { name: true, slug: true } },
    },
  });
  const map = new Map<string, any>();
  for (const wb of rows) {
    if (!discoverableWorkspaceIds.has(wb.workspaceId)) continue;
    const nodes = Array.isArray((wb.documentJson as any)?.nodes) ? (wb.documentJson as any).nodes : [];
    map.set(wb.id, {
      canonicalPath: whiteboardPath(wb.workspace.slug, wb.title, wb.routeCode),
      id: wb.id,
      title: wb.title,
      description: wb.description,
      workspaceId: wb.workspaceId,
      updatedAt: wb.updatedAt,
      elementCount: nodes.length,
      workspace: wb.workspace,
    });
  }
  return map;
}

// GET /api/favorites
// MVP0: WORKSPACE, SAVED_FILTER, BOARD — orphan favorites excluded.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;
    const discoverable = await listDiscoverableWorkspaceIds(userId, globalRole);
    const discoverSet = new Set(discoverable);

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
      .map((f) => f.targetId)
      .filter((id) => discoverSet.has(id));
    const savedFilterIds = favorites.filter((f) => f.targetType === 'SAVED_FILTER').map((f) => f.targetId);
    const boardIds = favorites.filter((f) => f.targetType === 'BOARD').map((f) => f.targetId);
    const whiteboardIds = favorites.filter((f) => f.targetType === 'WHITEBOARD').map((f) => f.targetId);

    const [workspaceById, savedFilterById, boardById, whiteboardById] = await Promise.all([
      hydrateWorkspaceCards(workspaceIds),
      hydrateSavedFilterCards(savedFilterIds, userId),
      hydrateBoardCards(boardIds, discoverSet),
      hydrateWhiteboardCards(whiteboardIds, discoverSet),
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
        if (f.targetType === 'BOARD') {
          const b = boardById.get(f.targetId);
          if (!b) return null;
          return {
            id: f.id,
            targetType: 'BOARD' as const,
            targetId: f.targetId,
            createdAt: f.createdAt,
            cardType: 'BOARD' as const,
            card: b,
          };
        }
        if (f.targetType === 'WHITEBOARD') {
          const wb = whiteboardById.get(f.targetId);
          if (!wb) return null;
          return {
            id: f.id,
            targetType: 'WHITEBOARD' as const,
            targetId: f.targetId,
            createdAt: f.createdAt,
            cardType: 'WHITEBOARD' as const,
            card: wb,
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
        error: 'Unsupported targetType (supports WORKSPACE, SAVED_FILTER, BOARD, WHITEBOARD)',
      });
    }

    if (typeof targetId !== 'string' || !targetId.trim()) {
      return res.status(400).json({ success: false, error: 'targetId is required' });
    }

    const globalRole = (req as any).user.globalRole as string | undefined;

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
    } else if (targetType === 'BOARD') {
      const board = await prisma.board.findUnique({
        where: { id: targetId },
        select: { id: true, workspaceId: true, archived: true },
      });
      if (!board || board.archived) return res.status(404).json({ success: false, error: 'Board not found' });
      const membership = await prisma.workspaceMembership.findFirst({
        where: { userId, workspaceId: board.workspaceId },
        select: { id: true },
      });
      if (!membership) return res.status(403).json({ success: false, error: 'Not allowed to favorite this board' });
    } else if (targetType === 'WHITEBOARD') {
      const wb = await prisma.whiteboard.findFirst({
        where: { id: targetId, archivedAt: null },
        select: { id: true, workspaceId: true },
      });
      if (!wb) return res.status(404).json({ success: false, error: 'Whiteboard not found' });
      const allowed = await can(userId, globalRole, wb.workspaceId, 'VIEW_WHITEBOARD');
      if (!allowed) return res.status(403).json({ success: false, error: 'Not allowed to favorite this whiteboard' });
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
        error: 'Unsupported targetType (supports WORKSPACE, SAVED_FILTER, BOARD, WHITEBOARD)',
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
