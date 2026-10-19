import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { incrementActivityTypeUsage } from '../../workspaces/services/workspace-metadata.js';

export type FlowStatusOption = {
  id: string;
  name: string;
  key: string;
  category: string;
  color?: string | null;
};

export type TypeChangePreview = {
  sameFlow: boolean;
  requiresStatusPick: boolean;
  sourceFlowId: string | null;
  targetFlowId: string | null;
  targetStatuses: FlowStatusOption[];
};

type Tx = Prisma.TransactionClient;

export async function resolveFlowIdForWorkspaceType(
  workspaceId: string,
  activityTypeId: string,
): Promise<string | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityFlowSchemaId: true },
  });
  if (!workspace?.activityFlowSchemaId) return null;

  const assignment = await prisma.activityFlowAssignment.findFirst({
    where: {
      flowSchemaId: workspace.activityFlowSchemaId,
      activityTypeId,
    },
    select: { flowId: true },
  });
  return assignment?.flowId ?? null;
}

export async function listStatusesForFlow(flowId: string): Promise<FlowStatusOption[]> {
  const flow = await prisma.activityFlow.findUnique({
    where: { id: flowId },
    select: { latestPublishedVersionId: true },
  });
  if (!flow?.latestPublishedVersionId) return [];

  const nodes = await prisma.activityFlowNodeVersion.findMany({
    where: {
      flowVersionId: flow.latestPublishedVersionId,
      statusId: { not: null },
    },
    include: {
      status: {
        select: { id: true, key: true, name: true, category: true, color: true },
      },
    },
  });

  const byId = new Map<string, FlowStatusOption>();
  for (const node of nodes) {
    if (!node.status) continue;
    byId.set(node.status.id, {
      id: node.status.id,
      key: node.status.key,
      name: node.status.name,
      category: node.status.category,
      color: node.status.color,
    });
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

async function getTypeLevelInWorkspace(workspaceId: string, activityTypeId: string): Promise<number | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (!workspace?.activityTypeSchemeId) return null;

  const assignment = await prisma.activityTypeSchemeAssignment.findFirst({
    where: {
      typeId: activityTypeId,
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
    },
    include: { schemeLevel: true },
  });
  return assignment?.schemeLevel.level ?? null;
}

export async function assertSameSchemeLevel(
  workspaceId: string,
  sourceTypeId: string,
  targetTypeId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [sourceLevel, targetLevel] = await Promise.all([
    getTypeLevelInWorkspace(workspaceId, sourceTypeId),
    getTypeLevelInWorkspace(workspaceId, targetTypeId),
  ]);
  if (sourceLevel == null || targetLevel == null) {
    return { ok: false, error: 'Unable to resolve activity type levels for this workspace scheme' };
  }
  if (sourceLevel !== targetLevel) {
    return { ok: false, error: 'Activity type can only be changed within the same scheme level' };
  }
  return { ok: true };
}

export async function buildTypeChangePreview(
  activityId: string,
  targetActivityTypeId: string,
): Promise<TypeChangePreview | { error: string; status: number }> {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true, activityTypeId: true },
  });
  if (!activity) return { error: 'Activity not found', status: 404 };

  const levelCheck = await assertSameSchemeLevel(
    activity.workspaceId,
    activity.activityTypeId,
    targetActivityTypeId,
  );
  if (!levelCheck.ok) return { error: levelCheck.error, status: 400 };

  const workspace = await prisma.workspace.findUnique({
    where: { id: activity.workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (workspace?.activityTypeSchemeId) {
    const typeInScheme = await prisma.activityTypeSchemeAssignment.findFirst({
      where: {
        typeId: targetActivityTypeId,
        schemeLevel: { schemeId: workspace.activityTypeSchemeId },
      },
    });
    if (!typeInScheme) {
      return { error: 'Activity type not available in this workspace', status: 400 };
    }
  }

  const [sourceFlowId, targetFlowId] = await Promise.all([
    resolveFlowIdForWorkspaceType(activity.workspaceId, activity.activityTypeId),
    resolveFlowIdForWorkspaceType(activity.workspaceId, targetActivityTypeId),
  ]);

  const sameFlow =
    sourceFlowId != null && targetFlowId != null && sourceFlowId === targetFlowId;
  const requiresStatusPick = !sameFlow;
  const targetStatuses = targetFlowId ? await listStatusesForFlow(targetFlowId) : [];

  return {
    sameFlow,
    requiresStatusPick,
    sourceFlowId,
    targetFlowId,
    targetStatuses,
  };
}

export async function applyActivityTypeChange(params: {
  activityId: string;
  targetActivityTypeId: string;
  targetStatusId?: string | null;
  actorId: string;
  tx?: Tx;
}): Promise<{ ok: true; typeKey: string } | { ok: false; error: string; status: number }> {
  const run = async (tx: Tx) => {
    const activity = await tx.activity.findUnique({
      where: { id: params.activityId },
      select: {
        id: true,
        workspaceId: true,
        activityTypeId: true,
        currentStatusId: true,
        activityType: { select: { key: true } },
      },
    });
    if (!activity) return { ok: false as const, error: 'Activity not found', status: 404 };

    if (params.targetActivityTypeId === activity.activityTypeId) {
      const t = await tx.activityType.findUnique({
        where: { id: activity.activityTypeId },
        select: { key: true },
      });
      return { ok: true as const, typeKey: t?.key ?? activity.activityType.key };
    }

    const levelCheck = await assertSameSchemeLevel(
      activity.workspaceId,
      activity.activityTypeId,
      params.targetActivityTypeId,
    );
    if (!levelCheck.ok) return { ok: false as const, error: levelCheck.error, status: 400 };

    const targetType = await tx.activityType.findUnique({
      where: { id: params.targetActivityTypeId },
      select: { id: true, key: true },
    });
    if (!targetType) return { ok: false as const, error: 'Activity type not found', status: 404 };

    const [sourceFlowId, targetFlowId] = await Promise.all([
      resolveFlowIdForWorkspaceType(activity.workspaceId, activity.activityTypeId),
      resolveFlowIdForWorkspaceType(activity.workspaceId, params.targetActivityTypeId),
    ]);

    const sameFlow =
      sourceFlowId != null && targetFlowId != null && sourceFlowId === targetFlowId;

    let nextStatusId = activity.currentStatusId;
    if (sameFlow) {
      // Q1.5.1: preserve current status — do not accept override from client
      nextStatusId = activity.currentStatusId;
    } else {
      if (!params.targetStatusId) {
        return {
          ok: false as const,
          error: 'currentStatusId is required when changing to a type with a different workflow',
          status: 400,
        };
      }
      const allowed = targetFlowId ? await listStatusesForFlow(targetFlowId) : [];
      if (!allowed.some((s) => s.id === params.targetStatusId)) {
        return { ok: false as const, error: 'Invalid status for target activity type workflow', status: 400 };
      }
      nextStatusId = params.targetStatusId;
    }

    await tx.activity.update({
      where: { id: activity.id },
      data: {
        activityTypeId: params.targetActivityTypeId,
        currentStatusId: nextStatusId,
      },
    });

    return { ok: true as const, typeKey: targetType.key };
  };

  const result = params.tx ? await run(params.tx) : await prisma.$transaction(run);
  if (result.ok && !params.tx) {
    const row = await prisma.activity.findUnique({
      where: { id: params.activityId },
      select: { workspaceId: true },
    });
    if (row) {
      await incrementActivityTypeUsage(row.workspaceId, result.typeKey);
    }
  }
  return result;
}
