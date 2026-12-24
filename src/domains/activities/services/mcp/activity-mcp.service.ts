import { ActivityEventType } from '@prisma/client';
import prisma from '../../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable, can } from '../../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../../platform/authz/workspace-authz.errors.js';
import { getHighestRank } from '../../lib/rank.js';
import {
  createActivityRecord,
  timedPrismaTransaction,
} from '../activity-create.service.js';
import { emitActivityStatusChange } from '../../../notifications/activity-notification-emitters.js';
import { incrementActivityTypeUsage } from '../../../workspaces/services/workspace-metadata.js';
import {
  buildCompletionEvents,
  createActivityEvent,
  isDoneStatus,
} from '../activity-events.service.js';
import { propagateParentStoryStatusFromAgentTask } from '../../core/parent-status-propagation.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../resolve-initial-activity-status.service.js';
import {
  archiveActivity as archiveActivityCore,
  restoreActivity as restoreActivityCore,
  ActivityArchiveError,
} from '../activity-archive.service.js';
import {
  activityCompactSelect,
  toActivityCompactSummary,
} from '../../../../platform/mcp/serializers/activity-compact.serializer.js';
import {
  CrossWorkspaceParentError,
  loadSchemeLevelProfile,
  validateActivityParentAssignment,
} from '../cross-workspace-parent.validation.js';
import { updateActivityFieldsShared } from '../update-activity-fields.shared.js';
import { validateMcpActivityFields } from './activity-mcp-field-validator.js';
import {
  listMoveTargetWorkspaces,
  moveActivitiesToWorkspace,
} from '../activity-move-workspace.service.js';

export type McpActor = { userId: string; globalRole: string | undefined };

export type McpServiceError = {
  ok: false;
  status: number;
  code: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'CONFLICT' | 'INTERNAL_ERROR' | 'AUTH_REQUIRED';
  message: string;
  details?: unknown;
};

export type McpServiceOk<T> = { ok: true; data: T; idempotent?: boolean };

function err(
  status: number,
  code: McpServiceError['code'],
  message: string,
  details?: unknown,
): McpServiceError {
  return { ok: false, status, code, message, details };
}

async function assertActivityEditable(actor: McpActor, workspaceId: string): Promise<McpServiceError | null> {
  try {
    await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    throw e;
  }
  if (!(await can(actor.userId, actor.globalRole, workspaceId, 'EDIT_ACTIVITIES'))) {
    return err(403, 'FORBIDDEN', 'Not allowed to edit activities in this workspace');
  }
  return null;
}

async function loadActivityForMcp(activityId: string) {
  return prisma.activity.findUnique({
    where: { id: activityId },
    select: {
      ...activityCompactSelect,
      archivedAt: true,
      activityTypeId: true,
      workspace: { select: { activityTypeSchemeId: true, slug: true, screenSchemeId: true } },
    },
  });
}

export async function mcpGetActivityParent(params: {
  activityId: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ parent: ReturnType<typeof toActivityCompactSummary> | null }> | McpServiceError> {
  const root = await prisma.activity.findUnique({
    where: { id: params.activityId },
    select: { id: true, workspaceId: true, archivedAt: true, parentId: true },
  });
  if (!root) return err(404, 'NOT_FOUND', 'Activity not found');
  if (root.archivedAt) return err(404, 'NOT_FOUND', 'Activity is archived');

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, root.workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    throw e;
  }

  if (!root.parentId) return { ok: true, data: { parent: null } };

  const parent = await prisma.activity.findFirst({
    where: { id: root.parentId, archivedAt: null },
    select: activityCompactSelect,
  });
  return { ok: true, data: { parent: parent ? toActivityCompactSummary(parent) : null } };
}

export async function mcpGetActivityChildren(params: {
  activityId: string;
  depth?: number;
  limit?: number;
  actor: McpActor;
}): Promise<McpServiceOk<{ items: ReturnType<typeof toActivityCompactSummary>[] }> | McpServiceError> {
  const depth = Math.min(Math.max(params.depth ?? 1, 1), 5);
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);

  const root = await prisma.activity.findUnique({
    where: { id: params.activityId },
    select: { id: true, workspaceId: true, archivedAt: true },
  });
  if (!root) return err(404, 'NOT_FOUND', 'Activity not found');
  if (root.archivedAt) return err(404, 'NOT_FOUND', 'Activity is archived');

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, root.workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    throw e;
  }

  const items: ReturnType<typeof toActivityCompactSummary>[] = [];
  let frontier = [root.id];

  for (let d = 0; d < depth && frontier.length && items.length < limit; d++) {
    const rows = await prisma.activity.findMany({
      where: { parentId: { in: frontier }, archivedAt: null },
      select: activityCompactSelect,
      orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }],
      take: limit - items.length,
    });
    for (const row of rows) {
      items.push(toActivityCompactSummary(row));
    }
    frontier = rows.map((r) => r.id);
  }

  return { ok: true, data: { items } };
}

export async function mcpCreateActivity(params: {
  workspaceId: string;
  activityTypeKey: string;
  summary: string;
  description?: string | null;
  parentId?: string | null;
  fields?: Record<string, unknown>;
  externalSource?: string | null;
  externalRequestId?: string | null;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const workspaceId = params.workspaceId?.trim();
  const activityTypeKey = params.activityTypeKey?.trim();
  const summary = params.summary?.trim();
  const externalSource = params.externalSource?.trim() || null;
  const externalRequestId = params.externalRequestId?.trim() || null;

  if (!workspaceId || !activityTypeKey || !summary) {
    return err(422, 'VALIDATION_ERROR', 'workspaceId, activityTypeKey, and summary are required');
  }

  if ((externalSource && !externalRequestId) || (!externalSource && externalRequestId)) {
    return err(422, 'VALIDATION_ERROR', 'externalSource and externalRequestId must both be provided or both omitted');
  }

  if (externalSource && externalRequestId) {
    const existing = await prisma.activity.findFirst({
      where: { workspaceId, externalSource, externalRequestId },
      select: activityCompactSelect,
    });
    if (existing) {
      return { ok: true, idempotent: true, data: { activity: toActivityCompactSummary(existing) } };
    }
  }

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    throw e;
  }
  if (!(await can(params.actor.userId, params.actor.globalRole, workspaceId, 'EDIT_ACTIVITIES'))) {
    return err(403, 'FORBIDDEN', 'Not allowed to create activities in this workspace');
  }

  const fieldValidation = await validateMcpActivityFields({
    workspaceId,
    fields: params.fields,
    allowSummary: false,
  });
  if (!fieldValidation.ok) {
    return err(422, 'VALIDATION_ERROR', fieldValidation.message, { invalidKeys: fieldValidation.invalidKeys });
  }

  const activityType = await prisma.activityType.findUnique({
    where: { key: activityTypeKey },
    select: { id: true, key: true },
  });
  if (!activityType) return err(422, 'VALIDATION_ERROR', `Unknown activityTypeKey: ${activityTypeKey}`);

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      slug: true,
      screenSchemeId: true,
      activityTypeSchemeId: true,
    },
  });
  if (!workspace) return err(404, 'NOT_FOUND', 'Workspace not found');
  if (!workspace.screenSchemeId) {
    return err(422, 'VALIDATION_ERROR', 'Workspace must have a Screen Scheme configured before creating activities');
  }

  const typeInScheme = workspace.activityTypeSchemeId
    ? await prisma.activityTypeSchemeAssignment.findFirst({
        where: { typeId: activityType.id, schemeLevel: { schemeId: workspace.activityTypeSchemeId } },
      })
    : null;
  if (!typeInScheme) return err(422, 'VALIDATION_ERROR', 'Activity type not available in this workspace');

  const normalizedParentId = params.parentId === '' ? null : params.parentId ?? null;
  if (normalizedParentId) {
    try {
      await validateActivityParentAssignment({
        childWorkspaceId: workspaceId,
        childActivityTypeId: activityType.id,
        parentActivityId: normalizedParentId,
      });
    } catch (e) {
      if (e instanceof CrossWorkspaceParentError) {
        return err(e.statusCode, 'VALIDATION_ERROR', e.message);
      }
      throw e;
    }
  } else {
    const profile = await loadSchemeLevelProfile(workspace.activityTypeSchemeId);
    const childLevel = profile?.typeIdToLevel.get(activityType.id);
    if (profile && childLevel != null && childLevel !== profile.maxLevel) {
      return err(422, 'VALIDATION_ERROR', 'Activity type is not allowed at root without a parent');
    }
  }

  const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
    workspaceId,
    activityTypeId: activityType.id,
  });
  const todoStatus = await prisma.activityStatus.findFirst({ where: { key: 'TODO' } });
  const preferredStatusId = resolvedInitial?.id ?? todoStatus?.id;
  if (!preferredStatusId) return err(500, 'INTERNAL_ERROR', 'Default status not found');
  const initialStatusRow =
    (await prisma.activityStatus.findUnique({ where: { id: preferredStatusId } })) ?? todoStatus;
  if (!initialStatusRow) return err(500, 'INTERNAL_ERROR', 'Default status not found');

  const existingRanks = (
    await prisma.activity.findMany({
      where: { workspaceId },
      select: { rank: true },
      orderBy: { rank: 'desc' },
      take: 1,
    })
  )
    .map((a) => a.rank)
    .filter((r): r is string => r != null);
  const newRank = getHighestRank(existingRanks);
  const completedAt = isDoneStatus(initialStatusRow) ? new Date() : null;
  const patch = fieldValidation.patch;

  const created = await timedPrismaTransaction(prisma, async (tx) =>
    createActivityRecord(tx, {
      workspaceId,
      workspaceSlug: workspace.slug,
      activityTypeId: activityType.id,
      summary,
      description: params.description?.trim() || null,
      creatorId: params.actor.userId,
      reporterId: params.actor.userId,
      assigneeId: patch.assigneeId ?? null,
      parentId: normalizedParentId,
      rank: newRank,
      startDate: patch.startDate ? new Date(String(patch.startDate)) : null,
      dueDate: patch.dueDate ? new Date(String(patch.dueDate)) : null,
      completedAt,
      currentStatusId: initialStatusRow.id,
      statusSnapshot: initialStatusRow,
      tags: patch.tags as never,
      priorityOptionId: patch.priorityOptionId ?? null,
      externalSource,
      externalRequestId,
      actorUserId: params.actor.userId,
    }),
  );

  await incrementActivityTypeUsage(workspaceId, activityType.key);

  if (patch.fieldUpdates && Object.keys(patch.fieldUpdates).length > 0) {
    const applied = await updateActivityFieldsShared({
      activityId: created.id,
      actorUserId: params.actor.userId,
      actorGlobalRole: params.actor.globalRole,
      patch: { fieldUpdates: patch.fieldUpdates },
    });
    if (!applied.ok) {
      return err(applied.status, applied.code as McpServiceError['code'], applied.message);
    }
  }

  const refreshed = await loadActivityForMcp(created.id);
  return { ok: true, data: { activity: toActivityCompactSummary((refreshed ?? created) as any) } };
}

export async function mcpUpdateActivityDescription(params: {
  activityId: string;
  description: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const activity = await loadActivityForMcp(params.activityId);
  if (!activity || activity.archivedAt) return err(404, 'NOT_FOUND', 'Activity not found');

  const denied = await assertActivityEditable(params.actor, activity.workspaceId);
  if (denied) return denied;

  const result = await updateActivityFieldsShared({
    activityId: params.activityId,
    actorUserId: params.actor.userId,
    actorGlobalRole: params.actor.globalRole,
    patch: { description: params.description },
  });
  if (!result.ok) return err(result.status, result.code, result.message);

  const refreshed = await loadActivityForMcp(params.activityId);
  if (!refreshed) return err(404, 'NOT_FOUND', 'Activity not found');
  return { ok: true, data: { activity: toActivityCompactSummary(refreshed) } };
}

export async function mcpUpdateActivityFields(params: {
  activityId: string;
  fields: Record<string, unknown>;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const activity = await loadActivityForMcp(params.activityId);
  if (!activity || activity.archivedAt) return err(404, 'NOT_FOUND', 'Activity not found');

  const denied = await assertActivityEditable(params.actor, activity.workspaceId);
  if (denied) return denied;

  const fieldValidation = await validateMcpActivityFields({
    workspaceId: activity.workspaceId,
    fields: params.fields,
    allowSummary: true,
  });
  if (!fieldValidation.ok) {
    return err(422, 'VALIDATION_ERROR', fieldValidation.message, { invalidKeys: fieldValidation.invalidKeys });
  }

  const result = await updateActivityFieldsShared({
    activityId: params.activityId,
    actorUserId: params.actor.userId,
    actorGlobalRole: params.actor.globalRole,
    patch: fieldValidation.patch,
  });
  if (!result.ok) return err(result.status, result.code, result.message);

  const refreshed = await loadActivityForMcp(params.activityId);
  if (!refreshed) return err(404, 'NOT_FOUND', 'Activity not found');
  return { ok: true, data: { activity: toActivityCompactSummary(refreshed) } };
}

async function assertNoDescendant(activityId: string, candidateParentId: string): Promise<boolean> {
  let cursorId: string | null = candidateParentId;
  let steps = 0;
  while (cursorId && steps < 50) {
    if (cursorId === activityId) return true;
    const row: { parentId: string | null } | null = await prisma.activity.findUnique({
      where: { id: cursorId },
      select: { parentId: true },
    });
    cursorId = row?.parentId ?? null;
    steps++;
  }
  return false;
}

export async function mcpChangeActivityParent(params: {
  activityId: string;
  newParentId?: string | null;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const activity = await loadActivityForMcp(params.activityId);
  if (!activity || activity.archivedAt) return err(404, 'NOT_FOUND', 'Activity not found');

  const denied = await assertActivityEditable(params.actor, activity.workspaceId);
  if (denied) return denied;

  const normalizedParentId = params.newParentId === '' ? null : params.newParentId ?? null;
  if (normalizedParentId === params.activityId) {
    return err(422, 'VALIDATION_ERROR', 'Invalid parent: cannot set parent to self');
  }

  if (normalizedParentId) {
    try {
      await validateActivityParentAssignment({
        childWorkspaceId: activity.workspaceId,
        childActivityTypeId: activity.activityTypeId,
        childActivityId: activity.id,
        parentActivityId: normalizedParentId,
      });
    } catch (e) {
      if (e instanceof CrossWorkspaceParentError) {
        return err(e.statusCode, 'VALIDATION_ERROR', e.message);
      }
      throw e;
    }
    if (await assertNoDescendant(activity.id, normalizedParentId)) {
      return err(422, 'VALIDATION_ERROR', 'Invalid reparent: cannot move an activity under itself or a descendant');
    }
  } else {
    const profile = await loadSchemeLevelProfile(activity.workspace.activityTypeSchemeId ?? null);
    const childLevel = profile?.typeIdToLevel.get(activity.activityTypeId);
    if (profile && childLevel != null && childLevel !== profile.maxLevel) {
      return err(422, 'VALIDATION_ERROR', 'Activity type is not allowed at root');
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.activity.update({
      where: { id: activity.id },
      data: { parentId: normalizedParentId },
      select: activityCompactSelect,
    });
    await createActivityEvent(tx, {
      activityId: activity.id,
      type: ActivityEventType.FIELD_CHANGED,
      actorId: params.actor.userId,
      fieldKey: 'parentId',
      fromValue: activity.parentId,
      toValue: normalizedParentId,
      meta: { fieldName: 'Parent' },
    });
    return row;
  });

  return { ok: true, data: { activity: toActivityCompactSummary(updated) } };
}

type TransitionRow = {
  transitionKey: string;
  name: string;
  fromStatus: { key: string; name: string };
  toStatus: { key: string; name: string; id: string };
};

function buildTransitionKey(fromKey: string, toKey: string, global: boolean): string {
  return global ? `global:${toKey}` : `${fromKey}->${toKey}`;
}

export async function mcpListActivityTransitions(params: {
  activityId: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ transitions: TransitionRow[] }> | McpServiceError> {
  const activity = await prisma.activity.findUnique({
    where: { id: params.activityId },
    include: {
      currentStatus: { select: { id: true, key: true, name: true } },
      workspace: {
        include: {
          activityFlowSchema: {
            include: { assignments: { include: { flow: true } } },
          },
        },
      },
    },
  });
  if (!activity || activity.archivedAt) return err(404, 'NOT_FOUND', 'Activity not found');

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, activity.workspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    throw e;
  }

  const transitions: TransitionRow[] = [];
  const schema = activity.workspace.activityFlowSchema;
  const assignment = schema?.assignments.find((a) => a.activityTypeId === activity.activityTypeId);
  if (!assignment?.flow.latestPublishedVersionId) {
    return { ok: true, data: { transitions } };
  }

  const flowVersion = await prisma.activityFlowVersion.findUnique({
    where: { id: assignment.flow.latestPublishedVersionId },
    include: {
      nodes: { include: { status: true } },
      transitions: { include: { toNode: { include: { status: true } } } },
    },
  });
  if (!flowVersion) return { ok: true, data: { transitions } };

  const currentNode = flowVersion.nodes.find((n) => n.statusId === activity.currentStatusId);
  if (!currentNode?.status) return { ok: true, data: { transitions } };

  for (const t of flowVersion.transitions.filter((x) => x.fromNodeId === currentNode.id)) {
    const toStatus = t.toNode.status;
    if (!toStatus) continue;
    transitions.push({
      transitionKey: buildTransitionKey(currentNode.status!.key, toStatus.key, false),
      name: t.label || `${currentNode.status!.name} → ${toStatus.name}`,
      fromStatus: { key: currentNode.status!.key, name: currentNode.status!.name },
      toStatus: { key: toStatus.key, name: toStatus.name, id: toStatus.id },
    });
  }

  for (const node of flowVersion.nodes) {
    if (!node.isGlobalEntry || !node.status || node.statusId === activity.currentStatusId) continue;
    transitions.push({
      transitionKey: buildTransitionKey(currentNode.status!.key, node.status.key, true),
      name: node.label || `Move to ${node.status.name}`,
      fromStatus: { key: currentNode.status!.key, name: currentNode.status!.name },
      toStatus: { key: node.status.key, name: node.status.name, id: node.status.id },
    });
  }

  return { ok: true, data: { transitions } };
}

export async function mcpTransitionActivity(params: {
  activityId: string;
  transitionKey: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const listed = await mcpListActivityTransitions({ activityId: params.activityId, actor: params.actor });
  if (!listed.ok) return listed;
  const match = listed.data.transitions.find((t) => t.transitionKey === params.transitionKey);
  if (!match) return err(422, 'VALIDATION_ERROR', 'Invalid or disallowed transitionKey');

  const activity = await prisma.activity.findUnique({
    where: { id: params.activityId },
    include: {
      currentStatus: true,
      assignee: { select: { id: true } },
      reporter: { select: { id: true } },
    },
  });
  if (!activity || activity.archivedAt) return err(404, 'NOT_FOUND', 'Activity not found');

  const denied = await assertActivityEditable(params.actor, activity.workspaceId);
  if (denied) return denied;

  const targetStatus = await prisma.activityStatus.findUnique({ where: { id: match.toStatus.id } });
  if (!targetStatus) return err(404, 'NOT_FOUND', 'Target status not found');

  const nextCompletedAt = isDoneStatus(targetStatus) ? activity.completedAt || new Date() : null;

  const { syncSessionsOnStatusChange } = await import('../time-tracking/work-session.service.js');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.activity.update({
      where: { id: activity.id },
      data: { currentStatusId: targetStatus.id, completedAt: nextCompletedAt },
      select: activityCompactSelect,
    });

    await syncSessionsOnStatusChange({
      activityId: activity.id,
      trackingMode: activity.trackingMode,
      fromCategory: activity.currentStatus?.category,
      toCategory: targetStatus.category,
      tx,
    });

    await createActivityEvent(tx, {
      activityId: activity.id,
      type: ActivityEventType.STATUS_CHANGED,
      actorId: params.actor.userId,
      fieldKey: 'currentStatus',
      fromValue: activity.currentStatus,
      toValue: targetStatus,
    });

    if (activity.currentStatusId !== targetStatus.id) {
      await emitActivityStatusChange(tx, {
        activityId: activity.id,
        workspaceId: activity.workspaceId,
        key: activity.key,
        summary: activity.summary,
        reporterId: activity.reporterId,
        assigneeId: activity.assigneeId,
        actorUserId: params.actor.userId,
        fromStatusName: activity.currentStatus.name,
        toStatusName: targetStatus.name,
      });
    }

    const completionEvents = buildCompletionEvents({
      activityId: activity.id,
      actorId: params.actor.userId,
      previousCompletedAt: activity.completedAt,
      nextCompletedAt,
    });
    for (const completionEvent of completionEvents) {
      await createActivityEvent(tx, completionEvent);
    }

    await propagateParentStoryStatusFromAgentTask(tx, {
      childActivityId: activity.id,
      actorUserId: params.actor.userId,
    });

    return row;
  });

  // MCP DONE → auto-confirm pending suggestions (default Confirm).
  if (isDoneStatus(targetStatus)) {
    try {
      const { computePendingSuggestions } = await import(
        '../time-tracking/time-suggestion.service.js'
      );
      const { confirmSessionSuggestions } = await import('../time-tracking/time-entry.service.js');
      const pending = await computePendingSuggestions(activity.id);
      if (pending.pendingMinutes > 0 || pending.suggestions.length > 0) {
        await confirmSessionSuggestions({
          activityId: activity.id,
          actorUserId: params.actor.userId,
          authorUserId: activity.assigneeId || params.actor.userId,
          sessionId: pending.openSessionId,
          days: pending.suggestions.map((s) => ({ workDate: s.workDate, minutes: s.minutes })),
          checkpointThrough: new Date(),
          keepSessionOpen: false,
        });
      }
    } catch (e) {
      console.warn('[mcpTransitionActivity] auto-confirm pending failed', e);
    }
  }

  return { ok: true, data: { activity: toActivityCompactSummary(updated) } };
}

export async function mcpArchiveActivity(params: {
  activityId: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const activity = await loadActivityForMcp(params.activityId);
  if (!activity) return err(404, 'NOT_FOUND', 'Activity not found');
  if (activity.archivedAt) return err(409, 'CONFLICT', 'Activity is already archived');

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, activity.workspaceId);
    if (!(await can(params.actor.userId, params.actor.globalRole, activity.workspaceId, 'ARCHIVE_ACTIVITIES'))) {
      return err(403, 'FORBIDDEN', 'Not allowed to archive activities');
    }
    await archiveActivityCore({ activityId: params.activityId, actorId: params.actor.userId });
  } catch (e) {
    if (e instanceof ActivityArchiveError) return err(e.statusCode, e.statusCode === 409 ? 'CONFLICT' : 'VALIDATION_ERROR', e.message);
    throw e;
  }

  const refreshed = await loadActivityForMcp(params.activityId);
  if (!refreshed) return err(404, 'NOT_FOUND', 'Activity not found');
  return { ok: true, data: { activity: toActivityCompactSummary(refreshed) } };
}

export async function mcpRestoreActivity(params: {
  activityId: string;
  actor: McpActor;
}): Promise<McpServiceOk<{ activity: ReturnType<typeof toActivityCompactSummary> }> | McpServiceError> {
  const activity = await loadActivityForMcp(params.activityId);
  if (!activity) return err(404, 'NOT_FOUND', 'Activity not found');
  if (!activity.archivedAt) return err(409, 'CONFLICT', 'Activity is not archived');

  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, activity.workspaceId);
    if (!(await can(params.actor.userId, params.actor.globalRole, activity.workspaceId, 'RESTORE_ARCHIVED_ITEMS'))) {
      return err(403, 'FORBIDDEN', 'Not allowed to restore archived activities');
    }
    await restoreActivityCore({ activityId: params.activityId, actorId: params.actor.userId });
  } catch (e) {
    if (e instanceof ActivityArchiveError) return err(e.statusCode, e.statusCode === 409 ? 'CONFLICT' : 'VALIDATION_ERROR', e.message);
    throw e;
  }

  const refreshed = await loadActivityForMcp(params.activityId);
  if (!refreshed) return err(404, 'NOT_FOUND', 'Activity not found');
  return { ok: true, data: { activity: toActivityCompactSummary(refreshed) } };
}

/** NGDEV-373 — MCP move targets (CREATE_ACTIVITIES workspaces). */
export async function mcpListMoveTargetWorkspaces(params: {
  actor: McpActor;
}): Promise<
  McpServiceOk<{ workspaces: Array<{ id: string; name: string; slug: string; type: string }> }> | McpServiceError
> {
  try {
    const workspaces = await listMoveTargetWorkspaces(params.actor.userId, params.actor.globalRole);
    return { ok: true, data: { workspaces } };
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    }
    throw e;
  }
}

async function resolveActivityTypeIdInWorkspace(
  workspaceId: string,
  activityTypeKey: string,
): Promise<{ id: string; key: string; name: string } | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (!workspace?.activityTypeSchemeId) return null;
  const assignment = await prisma.activityTypeSchemeAssignment.findFirst({
    where: {
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
      type: { key: activityTypeKey },
    },
    select: { type: { select: { id: true, key: true, name: true } } },
  });
  return assignment?.type ?? null;
}

/** NGDEV-373 — statuses available for a destination type key (move mapping). */
export async function mcpListMoveDestinationStatuses(params: {
  targetWorkspaceId: string;
  activityTypeKey: string;
  actor: McpActor;
}): Promise<
  McpServiceOk<{
    activityType: { id: string; key: string; name: string };
    statuses: Array<{ id: string; key: string; name: string; color: string | null; category: string }>;
  }> | McpServiceError
> {
  try {
    await assertWorkspaceReadable(params.actor.userId, params.actor.globalRole, params.targetWorkspaceId);
  } catch (e) {
    if (e instanceof WorkspaceAuthzError) {
      return err(e.statusCode, e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message);
    }
    throw e;
  }

  const typeKey = params.activityTypeKey.trim();
  if (!typeKey) return err(422, 'VALIDATION_ERROR', 'activityTypeKey is required');

  const activityType = await resolveActivityTypeIdInWorkspace(params.targetWorkspaceId, typeKey);
  if (!activityType) {
    return err(422, 'VALIDATION_ERROR', `activityTypeKey "${typeKey}" is not in the target workspace type scheme`);
  }

  const schema = await prisma.workspace.findUnique({
    where: { id: params.targetWorkspaceId },
    select: {
      activityFlowSchema: {
        select: {
          assignments: {
            where: { activityTypeId: activityType.id },
            select: {
              flow: { select: { latestPublishedVersionId: true } },
            },
          },
        },
      },
    },
  });

  const versionId = schema?.activityFlowSchema?.assignments[0]?.flow?.latestPublishedVersionId;
  if (!versionId) {
    return { ok: true, data: { activityType, statuses: [] } };
  }

  const version = await prisma.activityFlowVersion.findUnique({
    where: { id: versionId },
    select: { nodes: { select: { statusId: true } } },
  });
  const statusIds = [
    ...new Set(
      (version?.nodes ?? [])
        .map((n) => n.statusId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ];
  if (statusIds.length === 0) {
    return { ok: true, data: { activityType, statuses: [] } };
  }

  const statuses = await prisma.activityStatus.findMany({
    where: { id: { in: statusIds } },
    select: { id: true, key: true, name: true, color: true, category: true },
    orderBy: { name: 'asc' },
  });

  return { ok: true, data: { activityType, statuses } };
}

/** NGDEV-373 — move/remap via keys; reuses moveActivitiesToWorkspace. */
export async function mcpMoveActivitiesToWorkspace(params: {
  activityIds: string[];
  targetWorkspaceId: string;
  activityTypeKey: string;
  statusKey: string;
  actor: McpActor;
}): Promise<
  McpServiceOk<{
    moved: Array<{
      id: string;
      key: string;
      previousKey: string;
      previousWorkspaceId: string;
      workspaceId: string;
      clearedParent: boolean;
      clearedChildren: number;
    }>;
  }> | McpServiceError
> {
  const ids = [...new Set(params.activityIds.filter(Boolean))];
  if (ids.length === 0) return err(422, 'VALIDATION_ERROR', 'activityIds is required');
  const typeKey = params.activityTypeKey.trim();
  const statusKey = params.statusKey.trim();
  if (!params.targetWorkspaceId) return err(422, 'VALIDATION_ERROR', 'targetWorkspaceId is required');
  if (!typeKey) return err(422, 'VALIDATION_ERROR', 'activityTypeKey is required');
  if (!statusKey) return err(422, 'VALIDATION_ERROR', 'statusKey is required');

  const activityType = await resolveActivityTypeIdInWorkspace(params.targetWorkspaceId, typeKey);
  if (!activityType) {
    return err(422, 'VALIDATION_ERROR', `activityTypeKey "${typeKey}" is not in the target workspace type scheme`);
  }

  const statusList = await mcpListMoveDestinationStatuses({
    targetWorkspaceId: params.targetWorkspaceId,
    activityTypeKey: typeKey,
    actor: params.actor,
  });
  if (!statusList.ok) return statusList;
  const status = statusList.data.statuses.find((s) => s.key === statusKey);
  if (!status) {
    return err(
      422,
      'VALIDATION_ERROR',
      `statusKey "${statusKey}" is not in the published workflow for activityTypeKey "${typeKey}"`,
    );
  }

  try {
    const result = await moveActivitiesToWorkspace({
      activityIds: ids,
      targetWorkspaceId: params.targetWorkspaceId,
      activityTypeId: activityType.id,
      statusId: status.id,
      actorId: params.actor.userId,
      actorRole: params.actor.globalRole,
    });
    return { ok: true, data: result };
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR';
      return err(e.statusCode, code, e.message);
    }
    throw e;
  }
}
