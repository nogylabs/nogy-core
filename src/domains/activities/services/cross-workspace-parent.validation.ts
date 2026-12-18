import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

export type SchemeLevelProfile = {
  schemeId: string;
  minLevel: number;
  maxLevel: number;
  typeIdToLevel: Map<string, number>;
  typeKeys: Set<string>;
};

export class CrossWorkspaceParentError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400
  ) {
    super(message);
    this.name = 'CrossWorkspaceParentError';
  }
}

export async function loadSchemeLevelProfile(schemeId: string | null): Promise<SchemeLevelProfile | null> {
  if (!schemeId) return null;
  const assignments = await prisma.activityTypeSchemeAssignment.findMany({
    where: { schemeLevel: { schemeId } },
    include: {
      schemeLevel: true,
      type: { select: { key: true } },
    },
  });
  if (!assignments.length) return null;
  const typeIdToLevel = new Map<string, number>();
  const typeKeys = new Set<string>();
  let minLevel = Infinity;
  let maxLevel = -Infinity;
  for (const a of assignments) {
    typeIdToLevel.set(a.typeId, a.schemeLevel.level);
    typeKeys.add(a.type.key);
    minLevel = Math.min(minLevel, a.schemeLevel.level);
    maxLevel = Math.max(maxLevel, a.schemeLevel.level);
  }
  return { schemeId, minLevel, maxLevel, typeIdToLevel, typeKeys };
}

/**
 * Child workspace types eligible for Portfolio leaf → child-root parent bridge
 * (NG-606 + NGB-102 CUSTOM + NGB-115 / NG-777 OPS|BIZ_DEV|MARKETING).
 * Keep aligned with PORTFOLIO_ROLLUP_CHILD_TYPES.
 */
export const PORTFOLIO_BRIDGE_CHILD_TYPES = [
  'DEVELOPMENT',
  'CUSTOM',
  'OPS',
  'SERVICE_DESK',
  'DOCUMENTATION',
  'BIZ_DEV',
  'MARKETING',
] as const;
export type PortfolioBridgeChildType = (typeof PORTFOLIO_BRIDGE_CHILD_TYPES)[number];

export function isPortfolioBridgeChildType(type: string): type is PortfolioBridgeChildType {
  return (PORTFOLIO_BRIDGE_CHILD_TYPES as readonly string[]).includes(type);
}

export function assertNoTypeKeyOverlap(parent: SchemeLevelProfile, child: SchemeLevelProfile): void {
  for (const key of parent.typeKeys) {
    if (child.typeKeys.has(key)) {
      throw new CrossWorkspaceParentError(
        'Portfolio and child activity type schemes must not share type keys for cross-workspace hierarchy'
      );
    }
  }
}

/** R1–R7: Portfolio leaf may parent bridge-child scheme-root in a direct child workspace. */
export async function assertAllowedCrossWorkspaceParent(params: {
  portfolioWorkspaceId: string;
  childWorkspaceId: string;
  parentActivityId: string;
  childActivityTypeId: string;
}): Promise<void> {
  const { portfolioWorkspaceId, childWorkspaceId, parentActivityId, childActivityTypeId } = params;

  const [portfolioWs, childWs, parentActivity] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: portfolioWorkspaceId },
      select: { id: true, type: true, activityTypeSchemeId: true },
    }),
    prisma.workspace.findUnique({
      where: { id: childWorkspaceId },
      select: { id: true, type: true, parentId: true, activityTypeSchemeId: true },
    }),
    prisma.activity.findUnique({
      where: { id: parentActivityId },
      select: { id: true, workspaceId: true, activityTypeId: true },
    }),
  ]);

  if (!portfolioWs || portfolioWs.type !== 'PORTFOLIO') {
    throw new CrossWorkspaceParentError('Parent workspace must be a Portfolio');
  }
  if (!childWs || !isPortfolioBridgeChildType(childWs.type)) {
    throw new CrossWorkspaceParentError(
      'Child activity must belong to a Development, Custom, Ops, BizDev, or Marketing workspace under the Portfolio'
    );
  }
  if (childWs.parentId !== portfolioWorkspaceId) {
    throw new CrossWorkspaceParentError('Child workspace is not a direct child of this Portfolio');
  }
  if (!parentActivity || parentActivity.workspaceId !== portfolioWorkspaceId) {
    throw new CrossWorkspaceParentError('Parent activity must belong to the Portfolio workspace');
  }

  const parentProfile = await loadSchemeLevelProfile(portfolioWs.activityTypeSchemeId);
  const childProfile = await loadSchemeLevelProfile(childWs.activityTypeSchemeId);
  if (!parentProfile || !childProfile) {
    throw new CrossWorkspaceParentError('Both workspaces must have activity type schemes configured');
  }

  assertNoTypeKeyOverlap(parentProfile, childProfile);

  const parentLevel = parentProfile.typeIdToLevel.get(parentActivity.activityTypeId);
  const childLevel = childProfile.typeIdToLevel.get(childActivityTypeId);
  if (parentLevel == null || childLevel == null) {
    throw new CrossWorkspaceParentError('Unable to resolve activity type levels for cross-workspace parent');
  }

  if (parentLevel !== parentProfile.minLevel) {
    throw new CrossWorkspaceParentError(
      'Cross-workspace parent must be at the Portfolio scheme leaf level'
    );
  }
  if (childLevel !== childProfile.maxLevel) {
    throw new CrossWorkspaceParentError(
      'Cross-workspace child must be at the child workspace scheme root level'
    );
  }
}

export type PortfolioBridgeLevels = {
  portfolioId: string;
  portfolioSchemeMinLevel: number;
  childSchemeMaxLevel: number;
};

/** Scheme bounds for portfolio ↔ bridge-child workspace (NG-606 / NGB-102 / NGB-115). */
export async function resolvePortfolioBridgeLevels(
  childWorkspaceId: string
): Promise<PortfolioBridgeLevels | null> {
  const bridge = await resolvePortfolioForBridgeChildWorkspace(childWorkspaceId);
  if (!bridge) return null;
  const [portfolioWs, childWs] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: bridge.portfolioId },
      select: { activityTypeSchemeId: true },
    }),
    prisma.workspace.findUnique({
      where: { id: childWorkspaceId },
      select: { activityTypeSchemeId: true },
    }),
  ]);
  const parentProfile = await loadSchemeLevelProfile(portfolioWs?.activityTypeSchemeId ?? null);
  const childProfile = await loadSchemeLevelProfile(childWs?.activityTypeSchemeId ?? null);
  if (!parentProfile || !childProfile) return null;
  try {
    assertNoTypeKeyOverlap(parentProfile, childProfile);
  } catch {
    return null;
  }
  return {
    portfolioId: bridge.portfolioId,
    portfolioSchemeMinLevel: parentProfile.minLevel,
    childSchemeMaxLevel: childProfile.maxLevel,
  };
}

export function isCrossWorkspaceBridgeInsideDrop(params: {
  mode: 'before' | 'after' | 'inside';
  draggedWorkspaceId: string;
  targetWorkspaceId: string;
  draggedLevel: number;
  targetLevel: number;
  bridge: PortfolioBridgeLevels;
}): boolean {
  const { mode, draggedWorkspaceId, targetWorkspaceId, draggedLevel, targetLevel, bridge } = params;
  if (mode !== 'inside') return false;
  if (draggedWorkspaceId === targetWorkspaceId) return false;
  return (
    targetWorkspaceId === bridge.portfolioId &&
    draggedWorkspaceId !== bridge.portfolioId &&
    targetLevel === bridge.portfolioSchemeMinLevel &&
    draggedLevel === bridge.childSchemeMaxLevel
  );
}

/**
 * Resolve Portfolio parent for a bridge-eligible direct child
 * (DEVELOPMENT|CUSTOM|OPS|BIZ_DEV|MARKETING — NGB-102 / NGB-115).
 * Kept name `resolvePortfolioForDevelopmentWorkspace` as stable export alias.
 */
export async function resolvePortfolioForBridgeChildWorkspace(
  childWorkspaceId: string
): Promise<{ portfolioId: string } | null> {
  const ws = await prisma.workspace.findUnique({
    where: { id: childWorkspaceId },
    select: { type: true, parentId: true, parent: { select: { id: true, type: true } } },
  });
  if (!ws || !isPortfolioBridgeChildType(ws.type) || !ws.parentId || ws.parent?.type !== 'PORTFOLIO') {
    return null;
  }
  return { portfolioId: ws.parentId };
}

/** @deprecated Prefer resolvePortfolioForBridgeChildWorkspace — same bridge allowlist. */
export async function resolvePortfolioForDevelopmentWorkspace(
  childWorkspaceId: string
): Promise<{ portfolioId: string } | null> {
  return resolvePortfolioForBridgeChildWorkspace(childWorkspaceId);
}

/** Validate parent for create/reparent: same workspace (one level up) or cross-workspace bridge. */
export async function validateActivityParentAssignment(params: {
  childWorkspaceId: string;
  childActivityTypeId: string;
  childActivityId?: string;
  parentActivityId: string;
}): Promise<void> {
  const parent = await prisma.activity.findUnique({
    where: { id: params.parentActivityId },
    select: { id: true, workspaceId: true, activityTypeId: true },
  });
  if (!parent) {
    throw new CrossWorkspaceParentError('Parent activity not found', 404);
  }

  if (parent.workspaceId === params.childWorkspaceId) {
    const childWs = await prisma.workspace.findUnique({
      where: { id: params.childWorkspaceId },
      select: { activityTypeSchemeId: true },
    });
    if (!childWs?.activityTypeSchemeId) {
      throw new CrossWorkspaceParentError('Workspace has no activity type scheme configured');
    }
    const profile = await loadSchemeLevelProfile(childWs.activityTypeSchemeId);
    if (!profile) {
      throw new CrossWorkspaceParentError('Unable to resolve activity type levels for this workspace scheme');
    }
    const childLevel = profile.typeIdToLevel.get(params.childActivityTypeId);
    const parentLevel = profile.typeIdToLevel.get(parent.activityTypeId);
    if (childLevel == null || parentLevel == null) {
      throw new CrossWorkspaceParentError('Unable to resolve activity type levels for this workspace scheme');
    }
    if (parentLevel !== childLevel + 1) {
      throw new CrossWorkspaceParentError('Invalid parent: parent must be exactly one scheme level above child');
    }
    return;
  }

  const bridge = await resolvePortfolioForBridgeChildWorkspace(params.childWorkspaceId);
  if (!bridge) {
    throw new CrossWorkspaceParentError('Invalid parent: parent must be in the same workspace');
  }
  if (parent.workspaceId !== bridge.portfolioId) {
    throw new CrossWorkspaceParentError(
      'Child activities cannot parent activities outside their Portfolio'
    );
  }

  await assertAllowedCrossWorkspaceParent({
    portfolioWorkspaceId: bridge.portfolioId,
    childWorkspaceId: params.childWorkspaceId,
    parentActivityId: params.parentActivityId,
    childActivityTypeId: params.childActivityTypeId,
  });

  if (params.childActivityId) {
    let cursorId: string | null = parent.id;
    let steps = 0;
    while (cursorId && steps < 50) {
      if (cursorId === params.childActivityId) {
        throw new CrossWorkspaceParentError(
          'Invalid reparent: cannot move an activity under itself or a descendant'
        );
      }
      const row: { parentId: string | null } | null = await prisma.activity.findUnique({
        where: { id: cursorId },
        select: { parentId: true },
      });
      cursorId = row?.parentId ?? null;
      steps++;
    }
  }
}

export function federatedParentIdForTree(
  parentId: string | null,
  federatedIdSet: Set<string>
): string | null {
  if (!parentId) return null;
  return federatedIdSet.has(parentId) ? parentId : null;
}
