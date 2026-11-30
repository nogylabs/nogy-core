import prisma from '../../../platform/persistence/prisma.js';

export type FlowStatusRemapInput = {
  activityTypeId: string;
  fromStatusId: string;
  toStatusId: string;
};

export type FlowImpactOrphanStatus = {
  activityTypeId: string;
  activityTypeKey: string;
  activityTypeName: string;
  currentStatusId: string;
  currentStatusKey: string;
  currentStatusName: string;
  activityCount: number;
  suggestedTargetStatusId: string | null;
  targetStatuses: Array<{
    id: string;
    key: string;
    name: string;
    category?: string;
    color?: string;
  }>;
};

export type FlowImpactPreview = {
  workspaceCount: number;
  orphans: FlowImpactOrphanStatus[];
  requiresRemap: boolean;
};

type AssignmentInput = { activityTypeId: string; flowId: string };

async function getPublishedFlowStatuses(flowId: string): Promise<
  Array<{ id: string; key: string; name: string; category?: string; color?: string }>
> {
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
      status: { select: { id: true, key: true, name: true, category: true, color: true } },
    },
  });

  const byId = new Map<
    string,
    { id: string; key: string; name: string; category?: string; color?: string }
  >();
  for (const node of nodes) {
    if (!node.status) continue;
    byId.set(node.status.id, {
      id: node.status.id,
      key: node.status.key,
      name: node.status.name,
      category: node.status.category ?? undefined,
      color: node.status.color ?? undefined,
    });
  }
  return Array.from(byId.values());
}

function suggestTarget(
  current: { key: string; name: string },
  targets: Array<{ id: string; key: string; name: string }>
): string | null {
  const keyMatch = targets.find((t) => t.key.toLowerCase() === current.key.toLowerCase());
  if (keyMatch) return keyMatch.id;
  const nameMatch = targets.find((t) => t.name.toLowerCase() === current.name.toLowerCase());
  return nameMatch?.id ?? null;
}

/**
 * Preview orphan statuses when changing flow assignments for a flow schema.
 * Scope: workspaces with activityFlowSchemaId = schemaId.
 */
export async function previewFlowSchemaImpact(
  schemaId: string,
  proposedAssignments: AssignmentInput[]
): Promise<FlowImpactPreview> {
  const workspaces = await prisma.workspace.findMany({
    where: { activityFlowSchemaId: schemaId },
    select: { id: true },
  });
  const workspaceIds = workspaces.map((w) => w.id);
  if (workspaceIds.length === 0) {
    return { workspaceCount: 0, orphans: [], requiresRemap: false };
  }

  const existing = await prisma.activityFlowAssignment.findMany({
    where: { flowSchemaId: schemaId },
    select: { activityTypeId: true, flowId: true },
  });
  const existingByType = new Map(existing.map((a) => [a.activityTypeId, a.flowId]));

  const orphans: FlowImpactOrphanStatus[] = [];

  for (const assignment of proposedAssignments) {
    const prevFlowId = existingByType.get(assignment.activityTypeId);
    // New type mapping with no prior assignment: still check if activities exist under this type
    // with statuses outside the new flow (e.g. type reused after type-scheme change).
    if (prevFlowId === assignment.flowId) continue;

    const targetStatuses = await getPublishedFlowStatuses(assignment.flowId);
    const targetIds = new Set(targetStatuses.map((s) => s.id));

    const grouped = await prisma.activity.groupBy({
      by: ['currentStatusId'],
      where: {
        workspaceId: { in: workspaceIds },
        activityTypeId: assignment.activityTypeId,
        archivedAt: null,
        ...(targetIds.size > 0 ? { currentStatusId: { notIn: Array.from(targetIds) } } : {}),
      },
      _count: { _all: true },
    });

    if (grouped.length === 0) continue;

    const type = await prisma.activityType.findUnique({
      where: { id: assignment.activityTypeId },
      select: { id: true, key: true, name: true },
    });
    if (!type) continue;

    const statusIds = grouped.map((g) => g.currentStatusId);
    const statuses = await prisma.activityStatus.findMany({
      where: { id: { in: statusIds } },
      select: { id: true, key: true, name: true },
    });
    const statusById = new Map(statuses.map((s) => [s.id, s]));

    for (const row of grouped) {
      if (row._count._all <= 0) continue;
      const status = statusById.get(row.currentStatusId);
      if (!status) continue;
      orphans.push({
        activityTypeId: type.id,
        activityTypeKey: type.key,
        activityTypeName: type.name,
        currentStatusId: status.id,
        currentStatusKey: status.key,
        currentStatusName: status.name,
        activityCount: row._count._all,
        suggestedTargetStatusId: suggestTarget(status, targetStatuses),
        targetStatuses,
      });
    }
  }

  return {
    workspaceCount: workspaceIds.length,
    orphans,
    requiresRemap: orphans.length > 0,
  };
}

export type FlowRemapApplyResult = { updated: number; remaining: number };

export type FlowRemapApplyOptions = {
  /** Max activities to remap in this call. Omit = process all. */
  batchSize?: number;
};

export async function applyFlowStatusRemaps(
  tx: any,
  schemaId: string,
  remaps: FlowStatusRemapInput[],
  actorId?: string | null,
  opts?: FlowRemapApplyOptions
): Promise<FlowRemapApplyResult> {
  if (!remaps?.length) return { updated: 0, remaining: 0 };
  const { createActivityEventsMany } = await import(
    '../../activities/services/activity-events.service.js'
  );
  const { ActivityEventType } = await import('@prisma/client');

  const workspaces = await tx.workspace.findMany({
    where: { activityFlowSchemaId: schemaId },
    select: { id: true },
  });
  const workspaceIds = workspaces.map((w: { id: string }) => w.id);
  if (workspaceIds.length === 0) return { updated: 0, remaining: 0 };

  const statusIds = Array.from(
    new Set(remaps.flatMap((r) => [r.fromStatusId, r.toStatusId]).filter(Boolean))
  );
  const statuses = await tx.activityStatus.findMany({
    where: { id: { in: statusIds } },
    select: { id: true, key: true, name: true, category: true, color: true },
  });
  const statusById = new Map(statuses.map((s: { id: string }) => [s.id, s]));

  const hasBatchCap = typeof opts?.batchSize === 'number';
  let budget = hasBatchCap ? Math.max(0, Math.floor(opts!.batchSize!)) : Number.POSITIVE_INFINITY;
  let updated = 0;

  if (budget > 0) {
    for (const remap of remaps) {
      if (budget <= 0) break;
      if (!remap.activityTypeId || !remap.fromStatusId || !remap.toStatusId) {
        throw new Error('Each statusRemap must include activityTypeId, fromStatusId, toStatusId');
      }
      if (remap.fromStatusId === remap.toStatusId) continue;

      const take = Number.isFinite(budget) ? Math.floor(budget) : undefined;
      const affected = await tx.activity.findMany({
        where: {
          workspaceId: { in: workspaceIds },
          activityTypeId: remap.activityTypeId,
          currentStatusId: remap.fromStatusId,
          archivedAt: null,
        },
        select: { id: true },
        ...(take ? { take } : {}),
      });
      if (!affected.length) continue;

      const ids = affected.map((a: { id: string }) => a.id);
      const result = await tx.activity.updateMany({
        where: { id: { in: ids } },
        data: { currentStatusId: remap.toStatusId },
      });
      updated += result.count;
      budget -= result.count;

      const fromStatus = statusById.get(remap.fromStatusId) || { id: remap.fromStatusId };
      const toStatus = statusById.get(remap.toStatusId) || { id: remap.toStatusId };
      await createActivityEventsMany(
        tx,
        ids.map((activityId: string) => ({
          activityId,
          type: ActivityEventType.STATUS_CHANGED,
          actorId: actorId || null,
          fieldKey: 'currentStatus',
          fromValue: fromStatus,
          toValue: toStatus,
          meta: { source: 'scheme_status_remap' },
        }))
      );
    }
  }

  let remaining = 0;
  for (const remap of remaps) {
    if (!remap.activityTypeId || !remap.fromStatusId || !remap.toStatusId) continue;
    if (remap.fromStatusId === remap.toStatusId) continue;
    remaining += await tx.activity.count({
      where: {
        workspaceId: { in: workspaceIds },
        activityTypeId: remap.activityTypeId,
        currentStatusId: remap.fromStatusId,
        archivedAt: null,
      },
    });
  }

  return { updated, remaining };
}
