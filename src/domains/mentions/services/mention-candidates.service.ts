import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable, can, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { loadAvatarMetaByUserIds, toUserLiteDto } from '../../identity/user-avatar-enrichment.service.js';
import { isAnonymizedUser } from '../../identity/user-lite.dto.js';
import { runGlobalSearch } from '../../search/services/global-search.service.js';
import type { MentionSourceKind } from '../../notifications/mention-notification-emitters.js';

export type MentionCandidateDto = {
  id: string;
  kind: 'USER' | 'ACTIVITY';
  label: string;
  secondary?: string | null;
  avatarUrl?: string | null;
  avatarFileId?: string | null;
  activityKey?: string | null;
  workspaceId?: string | null;
};

export type ResolveSourceContext = {
  workspaceId: string;
  sourceKind: MentionSourceKind;
  sourceId: string;
};

export async function resolveMentionSourceContext(
  sourceKind: string,
  sourceId: string,
): Promise<ResolveSourceContext> {
  if (sourceKind === 'ACTIVITY') {
    const row = await prisma.activity.findUnique({
      where: { id: sourceId },
      select: { id: true, workspaceId: true },
    });
    if (!row) throw new WorkspaceAuthzError('Source not found', 404);
    return { workspaceId: row.workspaceId, sourceKind: 'ACTIVITY', sourceId: row.id };
  }
  if (sourceKind === 'ACTIVITY_COMMENT') {
    const row = await prisma.activityComment.findFirst({
      where: { id: sourceId, deletedAt: null },
      select: { id: true, activity: { select: { id: true, workspaceId: true } } },
    });
    if (!row) throw new WorkspaceAuthzError('Source not found', 404);
    return {
      workspaceId: row.activity.workspaceId,
      sourceKind: 'ACTIVITY_COMMENT',
      sourceId: row.id,
    };
  }
  if (sourceKind === 'WIKI_PAGE') {
    const row = await prisma.wikiPage.findFirst({
      where: { id: sourceId, archivedAt: null },
      select: { id: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (!row) throw new WorkspaceAuthzError('Source not found', 404);
    return {
      workspaceId: row.wikiSpace.workspaceId,
      sourceKind: 'WIKI_PAGE',
      sourceId: row.id,
    };
  }
  throw new WorkspaceAuthzError('Invalid sourceKind', 400);
}

async function listMentionableUsers(params: {
  workspaceId: string;
  actorUserId: string;
  actorGlobalRole?: string;
  q: string;
  limit: number;
}): Promise<MentionCandidateDto[]> {
  await assertWorkspaceReadable(params.actorUserId, params.actorGlobalRole, params.workspaceId);
  if (!(await can(params.actorUserId, params.actorGlobalRole, params.workspaceId, 'VIEW_ACTIVITIES'))) {
    throw new WorkspaceAuthzError('Access denied', 403);
  }

  const ws = await prisma.workspace.findUnique({
    where: { id: params.workspaceId },
    select: {
      ownerUserId: true,
      owner: {
        select: { id: true, email: true, fullName: true, lifecycleStatus: true, globalRole: true },
      },
      memberships: {
        where: { role: { in: ['GUEST', 'MEMBER', 'MANAGER'] } },
        select: {
          userId: true,
          user: {
            select: { id: true, email: true, fullName: true, lifecycleStatus: true, globalRole: true },
          },
        },
      },
    },
  });
  if (!ws) throw new WorkspaceAuthzError('Workspace not found', 404);

  const byId = new Map<string, { id: string; email: string | null; fullName: string | null; lifecycleStatus: string }>();
  const push = (u: { id: string; email: string | null; fullName: string | null; lifecycleStatus: string }) => {
    // ACTIVE only — owner + GUEST/MEMBER/MANAGER + instance ADMIN/SYSTEM_ADMIN with VIEW_ACTIVITIES.
    if (u.lifecycleStatus !== 'ACTIVE') return;
    if (isAnonymizedUser(u as any)) return;
    byId.set(u.id, u);
  };
  push(ws.owner as any);
  for (const m of ws.memberships) push(m.user as any);

  const admins = await prisma.user.findMany({
    where: {
      lifecycleStatus: 'ACTIVE',
      globalRole: { in: ['ADMIN', 'SYSTEM_ADMIN'] },
    },
    select: { id: true, email: true, fullName: true, lifecycleStatus: true, globalRole: true },
  });
  for (const u of admins) {
    if (byId.has(u.id)) continue;
    if (!(await can(u.id, u.globalRole, params.workspaceId, 'VIEW_ACTIVITIES'))) continue;
    push(u);
  }

  const q = params.q.trim().toLowerCase();
  let rows = [...byId.values()];
  if (q) {
    rows = rows.filter((u) => {
      const name = (u.fullName || '').toLowerCase();
      const email = (u.email || '').toLowerCase();
      return name.includes(q) || email.includes(q);
    });
  }
  rows = rows.slice(0, params.limit);

  const avatarByUserId = await loadAvatarMetaByUserIds(rows.map((r) => r.id));
  return rows.map((u) => {
    const lite = toUserLiteDto(
      {
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        lifecycleStatus: u.lifecycleStatus as any,
      },
      avatarByUserId,
    );
    return {
      id: lite.id,
      kind: 'USER' as const,
      label: lite.fullName || 'User',
      secondary: lite.email,
      avatarUrl: lite.avatarUrl,
      avatarFileId: lite.avatarFileId,
      workspaceId: params.workspaceId,
    };
  });
}

async function listMentionableActivities(params: {
  actorUserId: string;
  actorGlobalRole?: string;
  q: string;
  limit: number;
}): Promise<MentionCandidateDto[]> {
  const discoverable = await listDiscoverableWorkspaceIds(params.actorUserId, params.actorGlobalRole);
  if (discoverable.length === 0) return [];

  const q = params.q.trim();
  if (q.length >= 2) {
    const result = await runGlobalSearch({
      userId: params.actorUserId,
      globalRole: params.actorGlobalRole,
      q,
    });
    return result.activities.slice(0, params.limit).map((a) => ({
      id: a.id,
      kind: 'ACTIVITY' as const,
      label: a.summary,
      secondary: a.workspace.name,
      activityKey: a.key,
      workspaceId: a.workspace.id,
    }));
  }

  // Empty / short query: recent activities across discoverable workspaces
  const recent = await prisma.activity.findMany({
    where: { workspaceId: { in: discoverable } },
    orderBy: { updatedAt: 'desc' },
    take: params.limit,
    select: {
      id: true,
      key: true,
      summary: true,
      workspaceId: true,
      workspace: { select: { name: true } },
    },
  });
  return recent.map((a) => ({
    id: a.id,
    kind: 'ACTIVITY' as const,
    label: a.summary,
    secondary: a.workspace.name,
    activityKey: a.key,
    workspaceId: a.workspaceId,
  }));
}

export async function listMentionCandidates(params: {
  actorUserId: string;
  actorGlobalRole?: string;
  sourceKind: string;
  sourceId: string;
  kind: 'USER' | 'ACTIVITY';
  q?: string;
  limit?: number;
}): Promise<{ items: MentionCandidateDto[] }> {
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const ctx = await resolveMentionSourceContext(params.sourceKind, params.sourceId);
  await assertWorkspaceReadable(params.actorUserId, params.actorGlobalRole, ctx.workspaceId);

  if (params.kind === 'USER') {
    const items = await listMentionableUsers({
      workspaceId: ctx.workspaceId,
      actorUserId: params.actorUserId,
      actorGlobalRole: params.actorGlobalRole,
      q: params.q ?? '',
      limit,
    });
    return { items };
  }

  const items = await listMentionableActivities({
    actorUserId: params.actorUserId,
    actorGlobalRole: params.actorGlobalRole,
    q: params.q ?? '',
    limit,
  });
  return { items };
}
