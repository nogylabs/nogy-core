import { Router } from 'express';
import type { WorkspaceLifecycleStatus, WorkspaceRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  emitWorkspaceOwnerChanged,
  emitWorkspaceRoleChanged,
  emitWorkspaceUserAdded,
  emitWorkspaceUserRemoved,
} from '../../notifications/workspace-notification-emitters.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import { assertCan, assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  countDirectActiveChildren,
  fanOutParentMembersSameRoleOnChildren,
  revokeMembershipsOnDirectChildren,
} from '../services/workspace-membership-sync.service.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../../identity/user-avatar-enrichment.service.js';

const router = Router();

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function loadWorkspaceGate(workspaceId: string) {
  return prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, ownerUserId: true, lifecycleStatus: true },
  });
}

function assertActiveWorkspace(lifecycle: WorkspaceLifecycleStatus): void {
  if (lifecycle === 'ARCHIVED') {
    throw new WorkspaceAuthzError('Workspace is archived', 403);
  }
}

async function isExplicitNonOwnerManager(
  actorId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<boolean> {
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) return false;
  const ws = await loadWorkspaceGate(workspaceId);
  if (!ws || ws.ownerUserId === actorId) return false;
  const m = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { role: true },
  });
  return m?.role === 'MANAGER';
}

async function assertManagerMayTouchTargetMembership(
  actorId: string,
  globalRole: string | undefined,
  workspaceId: string,
  targetUserId: string
): Promise<void> {
  if (!(await isExplicitNonOwnerManager(actorId, globalRole, workspaceId))) return;
  const target = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    select: { role: true },
  });
  if (target?.role === 'MANAGER') {
    throw new WorkspaceAuthzError('Managers cannot modify or remove other managers', 403);
  }
}

function parseMembershipRole(role: unknown): WorkspaceRole | null {
  if (role === 'GUEST' || role === 'MEMBER' || role === 'MANAGER') return role;
  return null;
}

async function assertCanTransferOwnership(
  actorId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  if (isSystemAdmin(globalRole) || isAdmin(globalRole)) return;
  const ws = await loadWorkspaceGate(workspaceId);
  if (!ws || ws.ownerUserId !== actorId) {
    throw new WorkspaceAuthzError('Only the workspace owner or instance administrators may transfer ownership', 403);
  }
}

// GET /api/workspaces/:id/members
router.get('/:id/members', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);

    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        ownerUserId: true,
        visibility: true,
        owner: { select: { id: true, email: true, fullName: true, lifecycleStatus: true } },
        memberships: {
          where: { role: { in: ['GUEST', 'MEMBER', 'MANAGER'] } },
          select: {
            userId: true,
            role: true,
            createdAt: true,
            user: { select: { id: true, email: true, fullName: true, lifecycleStatus: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const managers = ws.memberships
      .filter((m) => m.role === 'MANAGER' && m.userId !== ws.ownerUserId)
      .map((m) => ({
        userId: m.user.id,
        email: m.user.email,
        fullName: m.user.fullName,
        lifecycleStatus: m.user.lifecycleStatus,
        role: m.role as WorkspaceRole,
        createdAt: m.createdAt.toISOString(),
      }));

    const members = ws.memberships
      .filter((m) => m.role === 'MEMBER')
      .map((m) => ({
        userId: m.user.id,
        email: m.user.email,
        fullName: m.user.fullName,
        lifecycleStatus: m.user.lifecycleStatus,
        role: m.role as WorkspaceRole,
        createdAt: m.createdAt.toISOString(),
      }));

    const namedGuests = ws.memberships
      .filter((m) => m.role === 'GUEST')
      .map((m) => ({
        userId: m.user.id,
        email: m.user.email,
        fullName: m.user.fullName,
        lifecycleStatus: m.user.lifecycleStatus,
        role: 'GUEST' as const,
        createdAt: m.createdAt.toISOString(),
      }));

    const guestsEveryone = ws.visibility === 'OPEN';

    const canManageMembers = await can(userId, globalRole, workspaceId, 'MANAGE_MEMBERS');
    const childWorkspaceCount = await countDirectActiveChildren(workspaceId);

    const memberUserIds = [
      ws.owner.id,
      ...managers.map((m) => m.userId),
      ...members.map((m) => m.userId),
      ...namedGuests.map((m) => m.userId),
    ];
    const avatarByUserId = await loadAvatarMetaByUserIds([...new Set(memberUserIds)]);

    const enrichMemberRow = (row: {
      userId: string;
      email: string | null;
      fullName: string | null;
      lifecycleStatus?: import('@prisma/client').UserLifecycleStatus;
      role: WorkspaceRole;
      createdAt: string;
    }) => {
      const lite = toUserLiteDto(
        {
          id: row.userId,
          email: row.email,
          fullName: row.fullName,
          lifecycleStatus: row.lifecycleStatus,
        },
        avatarByUserId,
      );
      return {
        ...row,
        email: lite.email,
        fullName: lite.fullName,
        avatarFileId: lite.avatarFileId,
        avatarVersion: lite.avatarVersion,
        avatarUrl: lite.avatarUrl,
      };
    };

    const ownerLite = toUserLiteDto(
      {
        id: ws.owner.id,
        email: ws.owner.email,
        fullName: ws.owner.fullName,
        lifecycleStatus: ws.owner.lifecycleStatus,
      },
      avatarByUserId,
    );

    return res.json({
      owner: {
        userId: ownerLite.id,
        email: ownerLite.email,
        fullName: ownerLite.fullName,
        lifecycleStatus: ownerLite.lifecycleStatus,
        avatarFileId: ownerLite.avatarFileId,
        avatarVersion: ownerLite.avatarVersion,
        avatarUrl: ownerLite.avatarUrl,
      },
      managers: managers.map(enrichMemberRow),
      members: members.map(enrichMemberRow),
      guests: {
        everyone: guestsEveryone,
        named: namedGuests.map(enrichMemberRow),
      },
      visibility: ws.visibility,
      meta: {
        canManageMembers,
        canTransferOwnership:
          isSystemAdmin(globalRole) ||
          isAdmin(globalRole) ||
          ws.ownerUserId === userId,
        /** NG-763 — Access fan-out modals when > 0 */
        childWorkspaceCount,
      },
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('List members error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

async function loadAssignableRoleFlags(
  workspaceId: string,
  code: 'ASSIGNABLE_USER' | 'CREATE_ACTIVITIES' = 'ASSIGNABLE_USER',
): Promise<Map<WorkspaceRole, boolean>> {
  const defaults: Record<WorkspaceRole, boolean> = {
    GUEST: false,
    MEMBER: true,
    MANAGER: true,
  };

  const perm = await prisma.permission.findUnique({
    where: { code },
    select: { id: true },
  });
  if (!perm) {
    return new Map(Object.entries(defaults) as [WorkspaceRole, boolean][]);
  }

  const rows = await prisma.workspaceRolePermission.findMany({
    where: {
      workspaceId,
      permissionId: perm.id,
      role: { in: ['GUEST', 'MEMBER', 'MANAGER'] },
    },
    select: { role: true, enabled: true },
  });

  const flags = new Map<WorkspaceRole, boolean>();
  for (const role of ['GUEST', 'MEMBER', 'MANAGER'] as const) {
    const row = rows.find((r) => r.role === role);
    flags.set(role, row?.enabled ?? defaults[role]);
  }
  return flags;
}

// GET /api/workspaces/:id/members/assignable
router.get('/:id/members/assignable', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const permissionRaw = typeof req.query.permission === 'string' ? req.query.permission.trim() : '';
    const permissionCode =
      permissionRaw === '' || permissionRaw === 'ASSIGNABLE_USER'
        ? 'ASSIGNABLE_USER'
        : permissionRaw === 'CREATE_ACTIVITIES'
          ? 'CREATE_ACTIVITIES'
          : null;
    if (!permissionCode) {
      return res.status(400).json({ success: false, message: 'Unsupported permission' });
    }

    await assertWorkspaceReadable(userId, globalRole, workspaceId);

    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        ownerUserId: true,
        owner: { select: { id: true, email: true, fullName: true, lifecycleStatus: true } },
        memberships: {
          where: { role: { in: ['GUEST', 'MEMBER', 'MANAGER'] } },
          select: {
            userId: true,
            role: true,
            user: { select: { id: true, email: true, fullName: true, lifecycleStatus: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const roleFlags = await loadAssignableRoleFlags(workspaceId, permissionCode);
    const users: Array<{
      id: string;
      email: string;
      fullName: string | null;
      role: WorkspaceRole | 'OWNER';
      avatarFileId: string | null;
      avatarVersion: string | null;
      avatarUrl: string | null;
    }> = [];
    const seen = new Set<string>();

    const avatarByUserId = await loadAvatarMetaByUserIds([
      ws.owner.id,
      ...ws.memberships.map((m) => m.user.id),
    ]);

    const pushUser = (
      row: {
        id: string;
        email: string | null;
        fullName: string | null;
        lifecycleStatus?: import('@prisma/client').UserLifecycleStatus;
      },
      role: WorkspaceRole | 'OWNER',
    ) => {
      if (!row.id || seen.has(row.id)) return;
      seen.add(row.id);
      const lite = toUserLiteDto(
        {
          id: row.id,
          email: row.email,
          fullName: row.fullName,
          lifecycleStatus: row.lifecycleStatus,
        },
        avatarByUserId,
      );
      users.push({
        id: lite.id,
        email: lite.email ?? '',
        fullName: lite.fullName,
        role,
        avatarFileId: lite.avatarFileId,
        avatarVersion: lite.avatarVersion,
        avatarUrl: lite.avatarUrl,
      });
    };

    pushUser(ws.owner, 'OWNER');

    for (const membership of ws.memberships) {
      if (membership.userId === ws.ownerUserId) continue;
      if (!roleFlags.get(membership.role)) continue;
      pushUser(membership.user, membership.role);
    }

    return res.json({ users });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('List assignable members error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/:id/members/directory-search?q=&take=
router.get('/:id/members/directory-search', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertCan(userId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    // NG-775-P8 — owner pick on Create child workspace: include existing members (incl. self)
    // and any ACTIVE system user (ADMIN / SYSTEM_ADMIN included).
    const includeExisting =
      req.query.includeExisting === '1' ||
      req.query.includeExisting === 'true' ||
      req.query.scope === 'ownerPick';
    const takeRaw = Number(req.query.take);
    const takeCap = includeExisting ? 200 : 50;
    const take = Number.isFinite(takeRaw)
      ? Math.min(Math.max(takeRaw, 1), takeCap)
      : includeExisting
        ? 100
        : 20;

    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        ownerUserId: true,
        memberships: { select: { userId: true } },
      },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const excluded = includeExisting
      ? []
      : [...new Set<string>([ws.ownerUserId, ...ws.memberships.map((m) => m.userId)])];

    const users = await prisma.user.findMany({
      where:
        q.length < 1
          ? {
              ...(excluded.length ? { id: { notIn: excluded } } : {}),
              lifecycleStatus: 'ACTIVE', globalRole:{not:'CUSTOMER'},
            }
          : {
              ...(excluded.length ? { id: { notIn: excluded } } : {}),
              lifecycleStatus: 'ACTIVE', globalRole:{not:'CUSTOMER'},
              OR: [
                { email: { contains: q, mode: 'insensitive' } },
                { fullName: { contains: q, mode: 'insensitive' } },
              ],
            },
      select: { id: true, email: true, fullName: true, lifecycleStatus: true },
      orderBy: { email: 'asc' },
      take,
    });

    const dirAvatarMap = await loadAvatarMetaByUserIds(users.map((u) => u.id));

    return res.json({
      items: users.map((u) => {
        const lite = toUserLiteDto(
          { id: u.id, email: u.email, fullName: u.fullName, lifecycleStatus: u.lifecycleStatus },
          dirAvatarMap,
        );
        return {
          id: lite.id,
          email: lite.email,
          fullName: lite.fullName,
          avatarFileId: lite.avatarFileId,
          avatarVersion: lite.avatarVersion,
          avatarUrl: lite.avatarUrl,
        };
      }),
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Directory search error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/:id/members/:userId/removal-impact
router.get('/:id/members/:userId/removal-impact', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const targetUserId = req.params.userId;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertCan(actorId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });
    await assertManagerMayTouchTargetMembership(actorId, globalRole, workspaceId, targetUserId);

    const ws = await loadWorkspaceGate(workspaceId);
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }
    if (targetUserId === ws.ownerUserId) {
      return res.status(400).json({ success: false, message: 'Cannot remove the workspace owner' });
    }

    const membership = await prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      select: { role: true },
    });
    if (!membership || !['GUEST', 'MEMBER', 'MANAGER'].includes(membership.role)) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    const [assignedActivityCount, reportedActivityCount] = await Promise.all([
      prisma.activity.count({
        where: { workspaceId, assigneeId: targetUserId },
      }),
      prisma.activity.count({
        where: { workspaceId, reporterId: targetUserId },
      }),
    ]);

    return res.json({
      assignedActivityCount,
      reportedActivityCount,
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Member removal impact error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspaces/:id/ownership/transfer-candidates?q=
router.get('/:id/ownership/transfer-candidates', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertCanTransferOwnership(actorId, globalRole, workspaceId);

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        ownerUserId: true,
        memberships: {
          where: { role: 'MANAGER' },
          select: {
            userId: true,
            user: { select: { id: true, email: true, fullName: true, globalRole: true } },
          },
        },
      },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const byId = new Map<string, { id: string; email: string | null; fullName: string | null }>();

    for (const m of ws.memberships) {
      if (m.userId === ws.ownerUserId) continue;
      byId.set(m.user.id, { id: m.user.id, email: m.user.email, fullName: m.user.fullName });
    }

    const admins = await prisma.user.findMany({
      where: {
        globalRole: { in: ['ADMIN', 'SYSTEM_ADMIN'] },
        NOT: { id: ws.ownerUserId },
      },
      select: { id: true, email: true, fullName: true },
      orderBy: { email: 'asc' },
      take: 200,
    });
    for (const u of admins) {
      byId.set(u.id, { id: u.id, email: u.email, fullName: u.fullName });
    }

    let users = [...byId.values()];
    if (q.length > 0) {
      users = users.filter(
        (u) =>
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.fullName && u.fullName.toLowerCase().includes(q)),
      );
    }

    return res.json({ users });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Transfer candidates error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/workspaces/:id/members
router.post('/:id/members', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const { userId: newMemberId, role, alsoAddToChildren } = req.body as {
      userId?: string;
      role?: WorkspaceRole;
      alsoAddToChildren?: boolean;
    };

    if (!newMemberId || typeof newMemberId !== 'string') {
      return res.status(400).json({ success: false, message: 'userId is required' });
    }

    const parsed = parseMembershipRole(role);
    const desiredRole: WorkspaceRole = parsed ?? 'MEMBER';

    await assertCan(actorId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });

    const ws = await loadWorkspaceGate(workspaceId);
    if (!ws) return res.status(404).json({ success: false, message: 'Workspace not found' });
    assertActiveWorkspace(ws.lifecycleStatus);

    if (newMemberId === ws.ownerUserId) {
      return res.status(400).json({ success: false, message: 'Owner is not added via membership' });
    }

    if (desiredRole === 'MANAGER' && (await isExplicitNonOwnerManager(actorId, globalRole, workspaceId))) {
      return res.status(403).json({ success: false, message: 'Managers may only add members or guests (not managers)' });
    }

    const userExists = await prisma.user.findUnique({ where: { id: newMemberId, globalRole:{not:'CUSTOMER'} }, select: { id: true } });
    if (!userExists) {
      return res.status(400).json({ success: false, message: 'Unknown user' });
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.workspaceMembership.create({
          data: {
            workspaceId,
            userId: newMemberId,
            role: desiredRole,
            createdBy: actorId,
          },
        });
        await emitWorkspaceUserAdded(tx, {
          workspaceId,
          actorUserId: actorId,
          affectedUserId: newMemberId,
          role: desiredRole,
        });
      });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        return res.status(409).json({ success: false, message: 'User is already a member of this workspace' });
      }
      throw e;
    }

    let fanOut: { created: number; skipped: number; childCount: number } | undefined;
    if (alsoAddToChildren === true) {
      fanOut = await fanOutParentMembersSameRoleOnChildren(workspaceId, [newMemberId], desiredRole, actorId);
    }

    return res.status(201).json({ success: true, fanOut });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Add member error:', err);
    const message = err instanceof Error ? err.message : '';
    if (message.includes('private workspace') || message.includes('23514')) {
      return res.status(409).json({ success: false, message: 'A service desk requires a private workspace' });
    }
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/workspaces/:id/members/batch
router.post('/:id/members/batch', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const { userIds, role, alsoAddToChildren } = req.body as {
      userIds?: unknown;
      role?: WorkspaceRole;
      alsoAddToChildren?: boolean;
    };

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ success: false, message: 'userIds must be a non-empty array' });
    }
    const ids = [...new Set(userIds.filter((x): x is string => typeof x === 'string' && x.length > 0))];
    if (ids.length === 0) {
      return res.status(400).json({ success: false, message: 'userIds must contain valid strings' });
    }

    const parsed = parseMembershipRole(role);
    const desiredRole: WorkspaceRole = parsed ?? 'MEMBER';

    await assertCan(actorId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });

    const ws = await loadWorkspaceGate(workspaceId);
    if (!ws) return res.status(404).json({ success: false, message: 'Workspace not found' });
    assertActiveWorkspace(ws.lifecycleStatus);

    if (desiredRole === 'MANAGER' && (await isExplicitNonOwnerManager(actorId, globalRole, workspaceId))) {
      return res.status(403).json({ success: false, message: 'Managers may only add members or guests (not managers)' });
    }

    const existingUsers = await prisma.user.findMany({
      where: { id: { in: ids },globalRole:{not:'CUSTOMER'} },
      select: { id: true },
    });
    if (existingUsers.length !== ids.length) {
      return res.status(400).json({ success: false, message: 'One or more user ids are unknown' });
    }

    let created = 0;
    let skipped = 0;
    await prisma.$transaction(async (tx) => {
      for (const newMemberId of ids) {
        if (newMemberId === ws.ownerUserId) {
          skipped += 1;
          continue;
        }
        try {
          await tx.workspaceMembership.create({
            data: {
              workspaceId,
              userId: newMemberId,
              role: desiredRole,
              createdBy: actorId,
            },
          });
          await emitWorkspaceUserAdded(tx, {
            workspaceId,
            actorUserId: actorId,
            affectedUserId: newMemberId,
            role: desiredRole,
          });
          created += 1;
        } catch (e: any) {
          if (e?.code === 'P2002') {
            skipped += 1;
          } else {
            throw e;
          }
        }
      }
    });

    let fanOut: { created: number; skipped: number; childCount: number } | undefined;
    if (alsoAddToChildren === true) {
      fanOut = await fanOutParentMembersSameRoleOnChildren(workspaceId, ids, desiredRole, actorId);
    }

    return res.status(201).json({ success: true, created, skipped, fanOut });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Batch add members error:', err);
    const message = err instanceof Error ? err.message : '';
    if (message.includes('private workspace') || message.includes('23514')) {
      return res.status(409).json({ success: false, message: 'A service desk requires a private workspace' });
    }
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PATCH /api/workspaces/:id/members/:userId
router.patch('/:id/members/:userId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const targetUserId = req.params.userId;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const { role } = req.body as { role?: WorkspaceRole };

    const nextRole = parseMembershipRole(role);
    if (!nextRole) {
      return res.status(400).json({ success: false, message: 'role must be GUEST, MEMBER, or MANAGER' });
    }

    await assertCan(actorId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });
    await assertManagerMayTouchTargetMembership(actorId, globalRole, workspaceId, targetUserId);

    const ws = await loadWorkspaceGate(workspaceId);
    if (!ws) return res.status(404).json({ success: false, message: 'Workspace not found' });
    assertActiveWorkspace(ws.lifecycleStatus);

    if (targetUserId === ws.ownerUserId) {
      return res.status(400).json({ success: false, message: 'Cannot change role of the workspace owner' });
    }

    if (nextRole === 'MANAGER' && (await isExplicitNonOwnerManager(actorId, globalRole, workspaceId))) {
      return res.status(403).json({ success: false, message: 'Managers cannot assign the MANAGER role' });
    }

    const before = await prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      select: { role: true },
    });
    if (!before || !['GUEST', 'MEMBER', 'MANAGER'].includes(before.role)) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    const updated = await prisma.workspaceMembership.updateMany({
      where: { workspaceId, userId: targetUserId, role: { in: ['GUEST', 'MEMBER', 'MANAGER'] } },
      data: { role: nextRole },
    });
    if (updated.count === 0) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    if (before.role !== nextRole) {
      await prisma.$transaction(async (tx) => {
        await emitWorkspaceRoleChanged(tx, {
          workspaceId,
          actorUserId: actorId,
          affectedUserId: targetUserId,
          previousRole: before.role,
          newRole: nextRole,
        });
      });
    }

    return res.json({ success: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Patch member error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// DELETE /api/workspaces/:id/members/:userId
router.delete('/:id/members/:userId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const targetUserId = req.params.userId;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const alsoRemoveFromChildren =
      req.body?.alsoRemoveFromChildren === true ||
      req.query?.alsoRemoveFromChildren === 'true' ||
      req.query?.alsoRemoveFromChildren === '1';

    await assertCan(actorId, globalRole, workspaceId, 'MANAGE_MEMBERS', { directResource: true });
    await assertManagerMayTouchTargetMembership(actorId, globalRole, workspaceId, targetUserId);

    const ws = await loadWorkspaceGate(workspaceId);
    if (!ws) return res.status(404).json({ success: false, message: 'Workspace not found' });
    assertActiveWorkspace(ws.lifecycleStatus);

    if (targetUserId === ws.ownerUserId) {
      return res.status(400).json({ success: false, message: 'Cannot remove the workspace owner' });
    }

    const del = await prisma.$transaction(async (tx) => {
      const removed = await tx.workspaceMembership.deleteMany({
        where: { workspaceId, userId: targetUserId, role: { in: ['GUEST', 'MEMBER', 'MANAGER'] } },
      });
      if (removed.count > 0) {
        await emitWorkspaceUserRemoved(tx, {
          workspaceId,
          actorUserId: actorId,
          affectedUserId: targetUserId,
        });
      }
      return removed.count;
    });
    if (del === 0) {
      return res.status(404).json({ success: false, message: 'Membership not found' });
    }

    let childrenRemoved = 0;
    if (alsoRemoveFromChildren) {
      childrenRemoved = await revokeMembershipsOnDirectChildren(workspaceId, targetUserId);
    }

    return res.json({ success: true, childrenRemoved });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Remove member error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/workspaces/:id/ownership/transfer
router.post('/:id/ownership/transfer', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const actorId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    const { newOwnerUserId } = req.body as { newOwnerUserId?: string };

    if (!newOwnerUserId || typeof newOwnerUserId !== 'string') {
      return res.status(400).json({ success: false, message: 'newOwnerUserId is required' });
    }

    await assertCanTransferOwnership(actorId, globalRole, workspaceId);

    const newUser = await prisma.user.findUnique({
      where: { id: newOwnerUserId },
      select: { id: true, globalRole: true },
    });
    if (!newUser) {
      return res.status(400).json({ success: false, message: 'Unknown user' });
    }

    const ws = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerUserId: true, lifecycleStatus: true },
    });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }
    try {
      assertActiveWorkspace(ws.lifecycleStatus);
    } catch (e) {
      if (sendAuthzError(res, e)) return;
      throw e;
    }

    const oldOwnerId = ws.ownerUserId;
    if (oldOwnerId === newOwnerUserId) {
      return res.status(400).json({ success: false, message: 'User is already the workspace owner' });
    }

    const newOwnerMembership = await prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: newOwnerUserId } },
      select: { role: true },
    });
    const gr = newUser.globalRole as string | undefined;
    const isGlobalPrivileged = isAdmin(gr) || isSystemAdmin(gr);
    const isWorkspaceManager = newOwnerMembership?.role === 'MANAGER';
    if (!isGlobalPrivileged && !isWorkspaceManager) {
      return res.status(400).json({
        success: false,
        message: 'New owner must be a workspace manager or an instance administrator',
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.workspace.update({
        where: { id: workspaceId },
        data: { ownerUserId: newOwnerUserId },
      });

      await tx.workspaceMembership.deleteMany({
        where: { workspaceId, userId: newOwnerUserId },
      });

      const oldRow = await tx.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: oldOwnerId } },
      });
      if (!oldRow) {
        await tx.workspaceMembership.create({
          data: {
            workspaceId,
            userId: oldOwnerId,
            role: 'MANAGER',
            createdBy: actorId,
          },
        });
      } else if (oldRow.role === 'MEMBER') {
        await tx.workspaceMembership.update({
          where: { workspaceId_userId: { workspaceId, userId: oldOwnerId } },
          data: { role: 'MANAGER' },
        });
      }

      await emitWorkspaceOwnerChanged(tx, {
        workspaceId,
        actorUserId: actorId,
        previousOwnerUserId: oldOwnerId,
        newOwnerUserId,
      });
    });

    return res.json({ success: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('Ownership transfer error:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
