import prisma from '../../../platform/persistence/prisma.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../../identity/user-avatar-enrichment.service.js';
import type { UserLiteDto } from '../../identity/user-lite.dto.js';

export type SearchOptionsUserRow = UserLiteDto;

/**
 * NG-095 BUG-095-2: assignee/reporter catalog for scoped workspace(s).
 * Q95.B2.1-D: MEMBER + MANAGER + workspace Owner + global ADMIN/SYSTEM_ADMIN (no GUEST).
 * Q95.B2.2-A: admins included even without workspace membership.
 * Q95.B2.3-C: cap 250; sort Owner → MANAGER → MEMBER → admins → A→Z within tier.
 */
export async function fetchSearchOptionsUsersForWorkspaces(workspaceIds: string[]): Promise<SearchOptionsUserRow[]> {
  if (workspaceIds.length === 0) return [];

  const workspaces = await prisma.workspace.findMany({
    where: { id: { in: workspaceIds } },
    select: { id: true, ownerUserId: true },
  });
  const ownerIds = new Set(workspaces.map((w) => w.ownerUserId));

  const memberships = await prisma.workspaceMembership.findMany({
    where: {
      workspaceId: { in: workspaceIds },
      role: { in: ['MEMBER', 'MANAGER'] },
    },
    select: { userId: true, role: true },
  });

  const adminUsers = await prisma.user.findMany({
    where: { globalRole: { in: ['ADMIN', 'SYSTEM_ADMIN'] }, lifecycleStatus: 'ACTIVE' },
    select: { id: true },
    orderBy: { email: 'asc' },
    take: 250,
  });

  const userIdSet = new Set<string>();
  ownerIds.forEach((uid) => userIdSet.add(uid));
  memberships.forEach((m) => userIdSet.add(m.userId));
  adminUsers.forEach((u) => userIdSet.add(u.id));

  if (userIdSet.size === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: [...userIdSet] }, lifecycleStatus: 'ACTIVE' },
    select: { id: true, email: true, fullName: true, globalRole: true, lifecycleStatus: true },
  });

  const membershipByUser = new Map<string, { hasManager: boolean; hasMember: boolean }>();
  for (const m of memberships) {
    const cur = membershipByUser.get(m.userId) || { hasManager: false, hasMember: false };
    if (m.role === 'MANAGER') cur.hasManager = true;
    if (m.role === 'MEMBER') cur.hasMember = true;
    membershipByUser.set(m.userId, cur);
  }

  function tierFor(userId: string): number {
    let t = 99;
    if (ownerIds.has(userId)) t = Math.min(t, 0);
    const mem = membershipByUser.get(userId);
    if (mem?.hasManager) t = Math.min(t, 1);
    if (mem?.hasMember) t = Math.min(t, 2);
    const u = users.find((x) => x.id === userId);
    if (u && (u.globalRole === 'ADMIN' || u.globalRole === 'SYSTEM_ADMIN')) t = Math.min(t, 3);
    return t;
  }

  const sorted = [...users].sort((a, b) => {
    const ta = tierFor(a.id);
    const tb = tierFor(b.id);
    if (ta !== tb) return ta - tb;
    const na = (a.fullName || a.email || '').toLowerCase();
    const nb = (b.fullName || b.email || '').toLowerCase();
    return na.localeCompare(nb);
  });

  const slice = sorted.slice(0, 250);
  const avatarMap = await loadAvatarMetaByUserIds(slice.map((u) => u.id));
  return slice.map((u) => toUserLiteDto(u, avatarMap));
}
