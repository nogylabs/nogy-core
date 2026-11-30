import prisma from '../../../platform/persistence/prisma.js';
import { listPortfolioRollupChildWorkspaceIds } from '../../workspaces/services/workspace-membership-sync.service.js';
import { loadSchemeLevelProfile } from './cross-workspace-parent.validation.js';

export type ActivityChildCapabilities = {
  canAddChild: boolean;
  canLinkChild: boolean;
  linkChildHasCandidates: boolean;
};

/** Pure hierarchy flags from scheme levels (no authz). */
export function deriveChildHierarchyFlags(params: {
  parentLevel: number | null | undefined;
  minLevel: number;
  maxLevel: number;
  workspaceType: string | null | undefined;
  hasChildWorkspaces: boolean;
}): {
  sameWorkspaceChildTypesExist: boolean;
  crossWorkspaceBridgeEligible: boolean;
  canAddChild: boolean;
  canLinkChild: boolean;
} {
  const parentLevel = params.parentLevel;
  const sameWorkspaceChildTypesExist =
    typeof parentLevel === 'number' &&
    Number.isFinite(parentLevel) &&
    parentLevel - 1 >= params.minLevel &&
    parentLevel - 1 <= params.maxLevel;

  const crossWorkspaceBridgeEligible =
    params.workspaceType === 'PORTFOLIO' &&
    typeof parentLevel === 'number' &&
    parentLevel === params.minLevel &&
    params.hasChildWorkspaces;

  return {
    sameWorkspaceChildTypesExist,
    crossWorkspaceBridgeEligible,
    canAddChild: sameWorkspaceChildTypesExist,
    canLinkChild: sameWorkspaceChildTypesExist || crossWorkspaceBridgeEligible,
  };
}

export async function resolveActivityChildCapabilities(
  activityId: string
): Promise<ActivityChildCapabilities> {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: {
      id: true,
      activityTypeId: true,
      workspaceId: true,
      workspace: { select: { type: true, activityTypeSchemeId: true } },
    },
  });
  if (!activity?.workspace.activityTypeSchemeId) {
    return { canAddChild: false, canLinkChild: false, linkChildHasCandidates: false };
  }

  const profile = await loadSchemeLevelProfile(activity.workspace.activityTypeSchemeId);
  if (!profile) {
    return { canAddChild: false, canLinkChild: false, linkChildHasCandidates: false };
  }

  const parentLevel = profile.typeIdToLevel.get(activity.activityTypeId) ?? null;
  let hasChildWorkspaces = false;
  if (activity.workspace.type === 'PORTFOLIO') {
    const childIds = await listPortfolioRollupChildWorkspaceIds(activity.workspaceId);
    hasChildWorkspaces = childIds.length > 0;
  }

  const flags = deriveChildHierarchyFlags({
    parentLevel,
    minLevel: profile.minLevel,
    maxLevel: profile.maxLevel,
    workspaceType: activity.workspace.type,
    hasChildWorkspaces,
  });

  if (!flags.canLinkChild) {
    return {
      canAddChild: flags.canAddChild,
      canLinkChild: false,
      linkChildHasCandidates: false,
    };
  }

  const { listLinkChildCandidates } = await import('./link-subworkspace-children.service.js');
  let linkChildHasCandidates = false;
  try {
    const items = await listLinkChildCandidates({
      parentActivityId: activityId,
      top: 1,
      q: '',
    });
    linkChildHasCandidates = items.length > 0;
  } catch {
    linkChildHasCandidates = false;
  }

  return {
    canAddChild: flags.canAddChild,
    canLinkChild: flags.canLinkChild,
    linkChildHasCandidates,
  };
}
