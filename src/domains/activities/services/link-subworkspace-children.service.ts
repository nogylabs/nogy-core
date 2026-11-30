import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { activityTextQWhereForWorkspace } from '../../search/services/activity-fts-engine.service.js';
import { listPortfolioRollupChildWorkspaceIds } from '../../workspaces/services/workspace-membership-sync.service.js';
import { deriveChildHierarchyFlags } from './activity-child-capabilities.service.js';
import {
  CrossWorkspaceParentError,
  assertAllowedCrossWorkspaceParent,
  loadSchemeLevelProfile,
  type SchemeLevelProfile,
  validateActivityParentAssignment,
} from './cross-workspace-parent.validation.js';

export type LinkChildCandidateItem = {
  id: string;
  key: string;
  summary: string;
  updatedAt: Date;
  workspaceId: string;
  workspaceSlug: string | null;
  workspaceName: string | null;
  activityType: {
    key: string;
    name: string;
    icon: string | null;
    color: string | null;
  } | null;
};

export type LinkChildFailure = { id: string; error: string };
export type LinkChildSuccess = {
  id: string;
  key: string;
  summary: string;
  workspaceId: string;
  activityType?: {
    id?: string;
    key: string;
    name: string;
    icon: string | null;
    color: string | null;
  } | null;
  currentStatus?: {
    id: string;
    key: string;
    name: string;
    color: string | null;
    category?: string | null;
  } | null;
  assignee?: { id: string; email: string | null; fullName: string | null } | null;
  priorityOption?: {
    id: string;
    key: string;
    name: string;
    color: string | null;
    weight?: number | null;
  } | null;
};

export type LinkChildParentContext = {
  parentId: string;
  workspaceId: string;
  activityTypeId: string;
  activityTypeSchemeId: string;
  workspaceType: string;
  workspaceName: string | null;
  workspaceSlug: string | null;
  profile: SchemeLevelProfile;
  parentLevel: number;
  sameWorkspaceLinkEligible: boolean;
  crossWorkspaceBridgeEligible: boolean;
};

/** Resolve parent activity for link-child APIs (same-WS and/or Portfolio bridge). */
export async function resolveLinkChildParent(
  parentActivityId: string
): Promise<LinkChildParentContext> {
  const parent = await prisma.activity.findUnique({
    where: { id: parentActivityId },
    select: {
      id: true,
      activityTypeId: true,
      workspaceId: true,
      workspace: {
        select: {
          id: true,
          type: true,
          name: true,
          slug: true,
          activityTypeSchemeId: true,
        },
      },
    },
  });
  if (!parent) {
    throw new CrossWorkspaceParentError('Activity not found', 404);
  }
  if (!parent.workspace.activityTypeSchemeId) {
    throw new CrossWorkspaceParentError('Workspace has no activity type scheme configured');
  }
  const profile = await loadSchemeLevelProfile(parent.workspace.activityTypeSchemeId);
  if (!profile) {
    throw new CrossWorkspaceParentError('Unable to resolve activity type scheme levels');
  }
  const parentLevel = profile.typeIdToLevel.get(parent.activityTypeId);
  if (parentLevel == null) {
    throw new CrossWorkspaceParentError('Parent activity type not available in this workspace scheme');
  }

  let hasChildWorkspaces = false;
  if (parent.workspace.type === 'PORTFOLIO') {
    const childIds = await listPortfolioRollupChildWorkspaceIds(parent.workspaceId);
    hasChildWorkspaces = childIds.length > 0;
  }

  const flags = deriveChildHierarchyFlags({
    parentLevel,
    minLevel: profile.minLevel,
    maxLevel: profile.maxLevel,
    workspaceType: parent.workspace.type,
    hasChildWorkspaces,
  });

  if (!flags.canLinkChild) {
    throw new CrossWorkspaceParentError(
      'Link child is not available for this activity (no eligible same-workspace or cross-workspace path)'
    );
  }

  return {
    parentId: parent.id,
    workspaceId: parent.workspaceId,
    activityTypeId: parent.activityTypeId,
    activityTypeSchemeId: parent.workspace.activityTypeSchemeId,
    workspaceType: parent.workspace.type,
    workspaceName: parent.workspace.name,
    workspaceSlug: parent.workspace.slug,
    profile,
    parentLevel,
    sameWorkspaceLinkEligible: flags.sameWorkspaceChildTypesExist,
    crossWorkspaceBridgeEligible: flags.crossWorkspaceBridgeEligible,
  };
}

/**
 * @deprecated Prefer resolveLinkChildParent. Kept for callers that still expect Portfolio leaf-only.
 */
export async function assertPortfolioLeafForLinkChildren(leafActivityId: string): Promise<{
  leafId: string;
  portfolioWorkspaceId: string;
  activityTypeSchemeId: string;
}> {
  const ctx = await resolveLinkChildParent(leafActivityId);
  if (!ctx.crossWorkspaceBridgeEligible) {
    throw new CrossWorkspaceParentError(
      'Link child (cross-workspace) is only available on Portfolio scheme-leaf activities'
    );
  }
  return {
    leafId: ctx.parentId,
    portfolioWorkspaceId: ctx.workspaceId,
    activityTypeSchemeId: ctx.activityTypeSchemeId,
  };
}

async function listSameWorkspaceCandidates(params: {
  ctx: LinkChildParentContext;
  take: number;
  q: string;
}): Promise<LinkChildCandidateItem[]> {
  const { ctx, take, q } = params;
  const childLevel = ctx.parentLevel - 1;
  const childTypeIds = [...ctx.profile.typeIdToLevel.entries()]
    .filter(([, level]) => level === childLevel)
    .map(([typeId]) => typeId);
  if (!childTypeIds.length) return [];

  let textFilter: Prisma.ActivityWhereInput | undefined;
  try {
    const raw = await activityTextQWhereForWorkspace(ctx.workspaceId, q);
    textFilter = raw as Prisma.ActivityWhereInput | undefined;
  } catch {
    textFilter = undefined;
  }

  const rows = await prisma.activity.findMany({
    where: {
      workspaceId: ctx.workspaceId,
      activityTypeId: { in: childTypeIds },
      parentId: null,
      id: { not: ctx.parentId },
      ...(textFilter ? textFilter : {}),
    },
    select: {
      id: true,
      key: true,
      summary: true,
      updatedAt: true,
      workspaceId: true,
      activityTypeId: true,
      activityType: { select: { key: true, name: true, icon: true, color: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take,
  });

  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    summary: row.summary,
    updatedAt: row.updatedAt,
    workspaceId: row.workspaceId,
    workspaceSlug: ctx.workspaceSlug,
    workspaceName: ctx.workspaceName,
    activityType: row.activityType,
  }));
}

async function listCrossWorkspaceBridgeCandidates(params: {
  ctx: LinkChildParentContext;
  take: number;
  q: string;
}): Promise<LinkChildCandidateItem[]> {
  const { ctx, take, q } = params;
  const childIds = await listPortfolioRollupChildWorkspaceIds(ctx.workspaceId);
  if (!childIds.length) return [];

  const childWorkspaces = await prisma.workspace.findMany({
    where: { id: { in: childIds } },
    select: {
      id: true,
      slug: true,
      name: true,
      activityTypeSchemeId: true,
    },
  });

  const perWorkspace: LinkChildCandidateItem[] = [];

  for (const ws of childWorkspaces) {
    if (!ws.activityTypeSchemeId) continue;
    const profile = await loadSchemeLevelProfile(ws.activityTypeSchemeId);
    if (!profile) continue;

    const rootTypeIds = [...profile.typeIdToLevel.entries()]
      .filter(([, level]) => level === profile.maxLevel)
      .map(([typeId]) => typeId);
    if (!rootTypeIds.length) continue;

    let textFilter: Prisma.ActivityWhereInput | undefined;
    try {
      const raw = await activityTextQWhereForWorkspace(ws.id, q);
      textFilter = raw as Prisma.ActivityWhereInput | undefined;
    } catch {
      textFilter = undefined;
    }

    const rows = await prisma.activity.findMany({
      where: {
        workspaceId: ws.id,
        activityTypeId: { in: rootTypeIds },
        parentId: null,
        ...(textFilter ? textFilter : {}),
      },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        workspaceId: true,
        activityTypeId: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: take * 2,
    });

    for (const row of rows) {
      try {
        await assertAllowedCrossWorkspaceParent({
          portfolioWorkspaceId: ctx.workspaceId,
          childWorkspaceId: ws.id,
          parentActivityId: ctx.parentId,
          childActivityTypeId: row.activityTypeId,
        });
      } catch {
        continue;
      }
      perWorkspace.push({
        id: row.id,
        key: row.key,
        summary: row.summary,
        updatedAt: row.updatedAt,
        workspaceId: row.workspaceId,
        workspaceSlug: ws.slug,
        workspaceName: ws.name,
        activityType: row.activityType,
      });
    }
  }

  return perWorkspace;
}

export async function listLinkChildCandidates(params: {
  parentActivityId?: string;
  /** @deprecated use parentActivityId */
  leafActivityId?: string;
  top?: number;
  q?: string;
}): Promise<LinkChildCandidateItem[]> {
  const parentActivityId = params.parentActivityId || params.leafActivityId;
  if (!parentActivityId) {
    throw new CrossWorkspaceParentError('parentActivityId is required');
  }
  const ctx = await resolveLinkChildParent(parentActivityId);
  const take = Math.max(1, Math.min(20, Number.isFinite(params.top) ? Number(params.top) : 5));
  const q = (params.q || '').trim();

  const buckets: LinkChildCandidateItem[] = [];
  if (ctx.sameWorkspaceLinkEligible) {
    buckets.push(...(await listSameWorkspaceCandidates({ ctx, take: take * 2, q })));
  }
  if (ctx.crossWorkspaceBridgeEligible) {
    buckets.push(...(await listCrossWorkspaceBridgeCandidates({ ctx, take, q })));
  }

  return buckets
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, take);
}

export async function linkOneChildToParent(params: {
  parentActivityId: string;
  childActivityId: string;
  actorId: string;
}): Promise<LinkChildSuccess> {
  const ctx = await resolveLinkChildParent(params.parentActivityId);

  const child = await prisma.activity.findUnique({
    where: { id: params.childActivityId },
    select: {
      id: true,
      key: true,
      summary: true,
      workspaceId: true,
      activityTypeId: true,
      parentId: true,
      parent: { select: { id: true, key: true, summary: true } },
    },
  });
  if (!child) {
    throw new CrossWorkspaceParentError('Activity not found', 404);
  }
  if (child.parentId) {
    throw new CrossWorkspaceParentError('Activity already has a parent');
  }
  if (child.id === ctx.parentId) {
    throw new CrossWorkspaceParentError('Activity cannot be linked as its own child');
  }

  await validateActivityParentAssignment({
    childWorkspaceId: child.workspaceId,
    childActivityTypeId: child.activityTypeId,
    childActivityId: child.id,
    parentActivityId: ctx.parentId,
  });

  const { createActivityEvent } = await import('./activity-events.service.js');
  const { ActivityEventType } = await import('@prisma/client');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.activity.update({
      where: { id: child.id },
      data: { parentId: ctx.parentId },
      select: {
        id: true,
        key: true,
        summary: true,
        workspaceId: true,
        parent: { select: { id: true, key: true, summary: true } },
        activityType: { select: { id: true, key: true, name: true, icon: true, color: true } },
        currentStatus: {
          select: { id: true, key: true, name: true, color: true, category: true },
        },
        assignee: { select: { id: true, email: true, fullName: true } },
        priorityOption: {
          select: { id: true, key: true, name: true, color: true, weight: true },
        },
      },
    });

    await createActivityEvent(tx, {
      activityId: child.id,
      type: ActivityEventType.FIELD_CHANGED,
      actorId: params.actorId,
      fieldKey: 'parentId',
      fromValue: child.parent
        ? { id: child.parent.id, key: child.parent.key, summary: child.parent.summary }
        : null,
      toValue: row.parent
        ? { id: row.parent.id, key: row.parent.key, summary: row.parent.summary }
        : null,
      meta: { fieldName: 'Parent' },
    });

    return row;
  });

  try {
    const { recomputeActivitySpentCaches } = await import(
      './time-tracking/spent-aggregate.service.js'
    );
    const { refreshEffectiveEstimate } = await import(
      './time-tracking/estimate-rollup.service.js'
    );
    await recomputeActivitySpentCaches(child.id);
    await recomputeActivitySpentCaches(ctx.parentId);
    await refreshEffectiveEstimate(child.id);
    await refreshEffectiveEstimate(ctx.parentId);
  } catch (recomputeErr) {
    console.warn('link-children time recompute failed', recomputeErr);
  }

  return {
    id: updated.id,
    key: updated.key,
    summary: updated.summary,
    workspaceId: updated.workspaceId,
    activityType: updated.activityType,
    currentStatus: updated.currentStatus,
    assignee: updated.assignee,
    priorityOption: updated.priorityOption,
  };
}

/** @deprecated Prefer linkOneChildToParent */
export async function linkOneChildToPortfolioLeaf(params: {
  leafActivityId: string;
  childActivityId: string;
  actorId: string;
}): Promise<LinkChildSuccess> {
  return linkOneChildToParent({
    parentActivityId: params.leafActivityId,
    childActivityId: params.childActivityId,
    actorId: params.actorId,
  });
}
