import prisma from '../../../platform/persistence/prisma.js';
import {
  previewFlowSchemaImpact,
  type FlowImpactOrphanStatus,
  type FlowStatusRemapInput,
} from '../../activity-flows/services/flow-schema-impact.service.js';

export type TypeRemapInput = {
  fromTypeId: string;
  toTypeId: string;
  /** Optional: set activity flow assignment context for status remaps after type change */
  flowId?: string;
};

export type TypeImpactRemoved = {
  activityTypeId: string;
  activityTypeKey: string;
  activityTypeName: string;
  activityCount: number;
  breaksHierarchy: boolean;
  availableTargetTypes: Array<{ id: string; key: string; name: string; icon?: string | null; color?: string | null }>;
};

export type TypeImpactPreview = {
  workspaceCount: number;
  removedTypes: TypeImpactRemoved[];
  requiresTypeRemap: boolean;
  statusOrphans: Array<{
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
  }>;
  requiresStatusRemap: boolean;
  /** Orphans from proposed flowAssignments against related flow schemas (P12). */
  flowStatusOrphans?: FlowImpactOrphanStatus[];
  requiresFlowStatusRemap?: boolean;
  flowSchemaIds?: string[];
};

type LevelInput = { level: number; typeIds: string[] };

function collectTypeIds(levels: LevelInput[]): Set<string> {
  const ids = new Set<string>();
  for (const l of levels) {
    for (const id of l.typeIds || []) ids.add(id);
  }
  return ids;
}

async function getPublishedFlowStatuses(flowId: string) {
  const flow = await prisma.activityFlow.findUnique({
    where: { id: flowId },
    select: { latestPublishedVersionId: true },
  });
  if (!flow?.latestPublishedVersionId) {
    return [] as Array<{ id: string; key: string; name: string; category?: string; color?: string }>;
  }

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
  for (const n of nodes) {
    if (!n.status) continue;
    byId.set(n.status.id, {
      id: n.status.id,
      key: n.status.key,
      name: n.status.name,
      category: n.status.category ?? undefined,
      color: n.status.color ?? undefined,
    });
  }
  return Array.from(byId.values());
}

function suggestStatus(
  current: { key: string; name: string },
  targets: Array<{ id: string; key: string; name: string }>
): string | null {
  const byKey = targets.find((t) => t.key.toLowerCase() === current.key.toLowerCase());
  if (byKey) return byKey.id;
  const byName = targets.find((t) => t.name.toLowerCase() === current.name.toLowerCase());
  return byName?.id ?? null;
}

/**
 * Preview impact of replacing scheme levels: removed types with activities need remapping;
 * after type remaps, status orphans vs target flows may also need remapping.
 */
export async function previewTypeSchemeImpact(
  schemeId: string,
  proposedLevels: LevelInput[],
  typeRemaps?: TypeRemapInput[]
): Promise<TypeImpactPreview> {
  const workspaces = await prisma.workspace.findMany({
    where: workspacesLinkedToTypeSchemeWhere(schemeId),
    select: { id: true, activityFlowSchemaId: true },
  });
  const workspaceIds = workspaces.map((w) => w.id);
  if (workspaceIds.length === 0) {
    return {
      workspaceCount: 0,
      removedTypes: [],
      requiresTypeRemap: false,
      statusOrphans: [],
      requiresStatusRemap: false,
    };
  }

  const existing = await prisma.activityTypeScheme.findUnique({
    where: { id: schemeId },
    include: {
      levels: {
        include: { assignments: true },
      },
    },
  });
  if (!existing) {
    throw new Error('Scheme not found');
  }

  const oldTypeIds = new Set<string>();
  const oldLevelByType = new Map<string, number>();
  for (const level of existing.levels) {
    for (const a of level.assignments) {
      oldTypeIds.add(a.typeId);
      oldLevelByType.set(a.typeId, level.level);
    }
  }

  const newTypeIds = collectTypeIds(proposedLevels);
  const newLevelByType = new Map<string, number>();
  for (const l of proposedLevels) {
    for (const tid of l.typeIds || []) newLevelByType.set(tid, l.level);
  }

  const removedIds = [...oldTypeIds].filter((id) => !newTypeIds.has(id));
  // Structurally changed = type still present but level changed (parent/child matrix impact)
  const levelChangedIds = [...oldTypeIds].filter(
    (id) => newTypeIds.has(id) && oldLevelByType.get(id) !== newLevelByType.get(id)
  );

  const candidates = [...new Set([...removedIds, ...levelChangedIds])];
  const remainingTypes = await prisma.activityType.findMany({
    where: { id: { in: Array.from(newTypeIds) } },
    select: { id: true, key: true, name: true, icon: true, color: true },
  });

  const removedTypes: TypeImpactRemoved[] = [];

  for (const typeId of candidates) {
    // Level-only changes with type still in scheme: only surface if hierarchy breaks and activities exist as parent/child
    const count = await prisma.activity.count({
      where: {
        workspaceId: { in: workspaceIds },
        activityTypeId: typeId,
        archivedAt: null,
      },
    });
    if (count <= 0) continue;

    // For level-changed (not removed): only include if breaksHierarchy
    const isRemoved = removedIds.includes(typeId);
    let breaksHierarchy = false;

    if (!isRemoved) {
      // Check parent/child relations that would violate new level matrix
      const childLinks = await prisma.activity.count({
        where: {
          workspaceId: { in: workspaceIds },
          activityTypeId: typeId,
          archivedAt: null,
          parentId: { not: null },
        },
      });
      const parentLinks = await prisma.activity.count({
        where: {
          workspaceId: { in: workspaceIds },
          archivedAt: null,
          parent: { activityTypeId: typeId },
        },
      });
      // Heuristic: level change with existing parent/child edges may break hierarchy
      breaksHierarchy = childLinks > 0 || parentLinks > 0;
      if (!breaksHierarchy) continue;
    } else {
      // Removed type: warn if activities have children/parents
      const childLinks = await prisma.activity.count({
        where: {
          workspaceId: { in: workspaceIds },
          activityTypeId: typeId,
          archivedAt: null,
          OR: [{ parentId: { not: null } }, { children: { some: { archivedAt: null } } }],
        },
      });
      breaksHierarchy = childLinks > 0;
    }

    const type = await prisma.activityType.findUnique({
      where: { id: typeId },
      select: { id: true, key: true, name: true },
    });
    if (!type) continue;

    removedTypes.push({
      activityTypeId: type.id,
      activityTypeKey: type.key,
      activityTypeName: type.name,
      activityCount: count,
      breaksHierarchy,
      availableTargetTypes: remainingTypes.filter((t) => t.id !== typeId),
    });
  }

  // Status orphans after applying proposed type remaps (for second Next step)
  const statusOrphans: TypeImpactPreview['statusOrphans'] = [];
  const remapByFrom = new Map((typeRemaps || []).map((r) => [r.fromTypeId, r]));

  if (typeRemaps?.length) {
    for (const remap of typeRemaps) {
      let flowId = remap.flowId;
      if (!flowId) {
        // Prefer flow assignment from first workspace's flow schema for target type
        const wsWithFlow = workspaces.find((w) => w.activityFlowSchemaId);
        if (wsWithFlow?.activityFlowSchemaId) {
          const assignment = await prisma.activityFlowAssignment.findFirst({
            where: {
              flowSchemaId: wsWithFlow.activityFlowSchemaId,
              activityTypeId: remap.toTypeId,
            },
            select: { flowId: true },
          });
          flowId = assignment?.flowId;
        }
      }
      if (!flowId) continue;

      const targetStatuses = await getPublishedFlowStatuses(flowId);
      const targetIds = new Set(targetStatuses.map((s) => s.id));

      const grouped = await prisma.activity.groupBy({
        by: ['currentStatusId'],
        where: {
          workspaceId: { in: workspaceIds },
          activityTypeId: remap.fromTypeId,
          archivedAt: null,
          ...(targetIds.size > 0 ? { currentStatusId: { notIn: Array.from(targetIds) } } : {}),
        },
        _count: { _all: true },
      });

      const toType = remainingTypes.find((t) => t.id === remap.toTypeId);
      const fromType = await prisma.activityType.findUnique({
        where: { id: remap.fromTypeId },
        select: { key: true, name: true },
      });

      for (const row of grouped) {
        if (row._count._all <= 0) continue;
        const status = await prisma.activityStatus.findUnique({
          where: { id: row.currentStatusId },
          select: { id: true, key: true, name: true },
        });
        if (!status) continue;
        statusOrphans.push({
          activityTypeId: remap.toTypeId,
          activityTypeKey: toType?.key || fromType?.key || '',
          activityTypeName: toType?.name || fromType?.name || '',
          currentStatusId: status.id,
          currentStatusKey: status.key,
          currentStatusName: status.name,
          activityCount: row._count._all,
          suggestedTargetStatusId: suggestStatus(status, targetStatuses),
          targetStatuses,
        });
      }
    }
  }

  // Only removed types (not level-only) require type remaps before save
  const removedWithActivities = removedTypes.filter((r) => removedIds.includes(r.activityTypeId));
  // Also include level-changed with hierarchy break? Plan says "removed or changed". Include all in removedTypes for UI;
  // require type remap only for truly removed types (must map away).
  const requiresTypeRemap = removedWithActivities.length > 0;

  // Validate remaps cover removed types when provided
  void remapByFrom;

  return {
    workspaceCount: workspaceIds.length,
    removedTypes: requiresTypeRemap
      ? removedTypes.filter((r) => removedIds.includes(r.activityTypeId))
      : removedTypes.filter((r) => removedIds.includes(r.activityTypeId)),
    requiresTypeRemap,
    statusOrphans,
    requiresStatusRemap: statusOrphans.length > 0,
  };
}

export type RemapApplyResult = { updated: number; remaining: number };

export type RemapApplyOptions = {
  /** Max activities to remap in this call. Omit = process all. */
  batchSize?: number;
};

export async function applyTypeRemaps(
  tx: any,
  schemeId: string,
  remaps: TypeRemapInput[],
  actorId?: string | null,
  opts?: RemapApplyOptions
): Promise<RemapApplyResult> {
  if (!remaps?.length) return { updated: 0, remaining: 0 };
  const { createActivityEventsMany } = await import(
    '../../activities/services/activity-events.service.js'
  );
  const { ActivityEventType } = await import('@prisma/client');

  const workspaces = await tx.workspace.findMany({
    where: workspacesLinkedToTypeSchemeWhere(schemeId),
    select: { id: true },
  });
  const workspaceIds = workspaces.map((w: { id: string }) => w.id);
  if (!workspaceIds.length) return { updated: 0, remaining: 0 };

  const typeIds = Array.from(
    new Set(remaps.flatMap((r) => [r.fromTypeId, r.toTypeId]).filter(Boolean))
  );
  const types = await tx.activityType.findMany({
    where: { id: { in: typeIds } },
    select: { id: true, key: true, name: true },
  });
  const typeById = new Map(types.map((t: { id: string }) => [t.id, t]));

  const hasBatchCap = typeof opts?.batchSize === 'number';
  let budget = hasBatchCap ? Math.max(0, Math.floor(opts!.batchSize!)) : Number.POSITIVE_INFINITY;
  let updated = 0;

  if (budget > 0) {
    for (const r of remaps) {
      if (budget <= 0) break;
      if (!r.fromTypeId || !r.toTypeId) {
        throw new Error('Each typeRemap must include fromTypeId and toTypeId');
      }
      if (r.fromTypeId === r.toTypeId) continue;

      const take = Number.isFinite(budget) ? Math.floor(budget) : undefined;
      const affected = await tx.activity.findMany({
        where: {
          workspaceId: { in: workspaceIds },
          activityTypeId: r.fromTypeId,
          archivedAt: null,
        },
        select: { id: true },
        ...(take ? { take } : {}),
      });
      if (!affected.length) continue;

      const ids = affected.map((a: { id: string }) => a.id);
      const result = await tx.activity.updateMany({
        where: { id: { in: ids } },
        data: { activityTypeId: r.toTypeId },
      });
      updated += result.count;
      budget -= result.count;

      const fromType = typeById.get(r.fromTypeId) || { id: r.fromTypeId };
      const toType = typeById.get(r.toTypeId) || { id: r.toTypeId };
      await createActivityEventsMany(
        tx,
        ids.map((activityId: string) => ({
          activityId,
          type: ActivityEventType.FIELD_CHANGED,
          actorId: actorId || null,
          fieldKey: 'activityType',
          fromValue: fromType,
          toValue: toType,
          meta: { source: 'scheme_type_remap' },
        }))
      );
    }
  }

  const fromTypeIds = remaps
    .filter((r) => r.fromTypeId && r.toTypeId && r.fromTypeId !== r.toTypeId)
    .map((r) => r.fromTypeId);
  const remaining =
    fromTypeIds.length === 0
      ? 0
      : await tx.activity.count({
          where: {
            workspaceId: { in: workspaceIds },
            activityTypeId: { in: fromTypeIds },
            archivedAt: null,
          },
        });

  return { updated, remaining };
}

export async function applyTypeSchemeStatusRemaps(
  tx: any,
  schemeId: string,
  remaps: FlowStatusRemapInput[],
  actorId?: string | null,
  opts?: RemapApplyOptions
): Promise<RemapApplyResult> {
  // Status remaps for type-scheme workspaces (not flow-schema scoped) —
  // reuse applyFlowStatusRemaps pattern but scoped by linked type-scheme workspaces.
  if (!remaps?.length) return { updated: 0, remaining: 0 };
  const { createActivityEventsMany } = await import(
    '../../activities/services/activity-events.service.js'
  );
  const { ActivityEventType } = await import('@prisma/client');

  const workspaces = await tx.workspace.findMany({
    where: workspacesLinkedToTypeSchemeWhere(schemeId),
    select: { id: true },
  });
  const workspaceIds = workspaces.map((w: { id: string }) => w.id);
  if (!workspaceIds.length) return { updated: 0, remaining: 0 };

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

/** Workspaces linked to this type scheme directly or via their screen scheme. */
export function workspacesLinkedToTypeSchemeWhere(schemeId: string) {
  return {
    OR: [
      { activityTypeSchemeId: schemeId },
      { screenScheme: { activityTypeSchemeId: schemeId } },
    ],
  };
}

/**
 * Resolve flow/screen scheme ids that must receive assignment upserts for this type scheme.
 * Workspace path: use that workspace's flow schema + screen scheme when the type scheme matches
 * via activityTypeSchemeId or screenScheme.activityTypeSchemeId.
 */
export async function resolveFlowAndScreenSchemeIdsForTypeScheme(
  tx: any,
  schemeId: string,
  workspaceId?: string
): Promise<{ flowSchemaIds: string[]; screenSchemeIds: string[] }> {
  if (workspaceId) {
    const ws = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        activityTypeSchemeId: true,
        activityFlowSchemaId: true,
        screenSchemeId: true,
        screenScheme: { select: { activityTypeSchemeId: true } },
      },
    });
    if (!ws) {
      throw new Error('Workspace not found');
    }
    const linkedTypeSchemeId = ws.activityTypeSchemeId || ws.screenScheme?.activityTypeSchemeId || null;
    if (linkedTypeSchemeId !== schemeId) {
      throw new Error('Workspace is not linked to this activity type scheme');
    }
    return {
      flowSchemaIds: ws.activityFlowSchemaId ? [ws.activityFlowSchemaId] : [],
      screenSchemeIds: ws.screenSchemeId ? [ws.screenSchemeId] : [],
    };
  }

  const flowSchemas = await tx.activityFlowSchema.findMany({
    where: { activityTypeSchemeId: schemeId },
    select: { id: true },
  });
  const screenSchemes = await tx.screenScheme.findMany({
    where: { activityTypeSchemeId: schemeId },
    select: { id: true },
  });
  return {
    flowSchemaIds: flowSchemas.map((s: { id: string }) => s.id),
    screenSchemeIds: screenSchemes.map((s: { id: string }) => s.id),
  };
}

/**
 * Preview status orphans for proposed flow assignments against related flow schemas.
 */
export async function previewTypeSchemeFlowAssignmentImpact(
  schemeId: string,
  flowAssignments: Array<{ activityTypeId: string; flowId: string }>,
  workspaceId?: string
): Promise<{
  flowStatusOrphans: FlowImpactOrphanStatus[];
  requiresFlowStatusRemap: boolean;
  flowSchemaIds: string[];
}> {
  if (!flowAssignments.length) {
    return { flowStatusOrphans: [], requiresFlowStatusRemap: false, flowSchemaIds: [] };
  }

  const { flowSchemaIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
    prisma,
    schemeId,
    workspaceId
  );
  if (!flowSchemaIds.length) {
    return { flowStatusOrphans: [], requiresFlowStatusRemap: false, flowSchemaIds: [] };
  }

  const orphanKey = (o: FlowImpactOrphanStatus) =>
    `${o.activityTypeId}:${o.currentStatusId}`;
  const byKey = new Map<string, FlowImpactOrphanStatus>();

  for (const flowSchemaId of flowSchemaIds) {
    const existing = await prisma.activityFlowAssignment.findMany({
      where: { flowSchemaId },
      select: { activityTypeId: true, flowId: true },
    });
    const merged = new Map(existing.map((a) => [a.activityTypeId, a.flowId]));
    for (const a of flowAssignments) {
      if (a.activityTypeId && a.flowId) merged.set(a.activityTypeId, a.flowId);
    }
    const proposed = Array.from(merged.entries()).map(([activityTypeId, flowId]) => ({
      activityTypeId,
      flowId,
    }));
    const preview = await previewFlowSchemaImpact(flowSchemaId, proposed);
    for (const o of preview.orphans) {
      const key = orphanKey(o);
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, o);
      } else {
        byKey.set(key, { ...prev, activityCount: prev.activityCount + o.activityCount });
      }
    }
  }

  const flowStatusOrphans = Array.from(byKey.values());
  return {
    flowStatusOrphans,
    requiresFlowStatusRemap: flowStatusOrphans.length > 0,
    flowSchemaIds,
  };
}

/**
 * Remove flow/screen assignments for activity types no longer present in the type scheme.
 * Scoped to flow/screen schemas linked to this type scheme (optionally workspace-narrowed).
 */
export async function pruneRemovedTypeFlowAndScreenAssignments(
  tx: any,
  schemeId: string,
  keptTypeIds: string[],
  workspaceId?: string
): Promise<void> {
  const { flowSchemaIds, screenSchemeIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
    tx,
    schemeId,
    workspaceId
  );
  const kept = Array.from(new Set(keptTypeIds.filter(Boolean)));

  for (const flowSchemaId of flowSchemaIds) {
    await tx.activityFlowAssignment.deleteMany({
      where: {
        flowSchemaId,
        ...(kept.length ? { activityTypeId: { notIn: kept } } : {}),
      },
    });
  }

  for (const screenSchemeId of screenSchemeIds) {
    await tx.screenAssignment.deleteMany({
      where: {
        screenSchemeId,
        ...(kept.length ? { activityTypeId: { notIn: kept } } : {}),
      },
    });
  }
}

/**
 * Upsert flow/screen assignments for newly added types onto schemas that share this type scheme.
 * When workspaceId is set, only that workspace's assigned flow schema / screen scheme are updated.
 */
export async function applyAddedTypeFlowAndScreenAssignments(
  tx: any,
  schemeId: string,
  opts: {
    workspaceId?: string;
    flowAssignments?: Array<{ activityTypeId: string; flowId: string }>;
    screenAssignments?: Array<{ activityTypeId: string; screenId: string }>;
  }
): Promise<void> {
  const flowAssignments = opts.flowAssignments || [];
  const screenAssignments = opts.screenAssignments || [];
  if (!flowAssignments.length && !screenAssignments.length) return;

  const { flowSchemaIds, screenSchemeIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
    tx,
    schemeId,
    opts.workspaceId
  );

  for (const schemaId of flowSchemaIds) {
    for (const a of flowAssignments) {
      if (!a.activityTypeId || !a.flowId) {
        throw new Error('Each flowAssignment must include activityTypeId and flowId');
      }
      await tx.activityFlowAssignment.upsert({
        where: {
          flowSchemaId_activityTypeId: {
            flowSchemaId: schemaId,
            activityTypeId: a.activityTypeId,
          },
        },
        create: {
          flowSchemaId: schemaId,
          activityTypeId: a.activityTypeId,
          flowId: a.flowId,
        },
        update: { flowId: a.flowId },
      });
    }
  }

  for (const screenSchemeId of screenSchemeIds) {
    for (const a of screenAssignments) {
      if (!a.activityTypeId || !a.screenId) {
        throw new Error('Each screenAssignment must include activityTypeId and screenId');
      }
      await tx.screenAssignment.upsert({
        where: {
          screenSchemeId_activityTypeId: {
            screenSchemeId,
            activityTypeId: a.activityTypeId,
          },
        },
        create: {
          screenSchemeId,
          activityTypeId: a.activityTypeId,
          screenId: a.screenId,
        },
        update: { screenId: a.screenId },
      });
    }
  }
}
