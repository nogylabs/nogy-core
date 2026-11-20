import { ActivityEventType, ActivityRecencyType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { assertCan, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { allocateNextActivityKey } from './activity-key-allocation.service.js';
import { createActivityEvent } from './activity-events.service.js';
import { touchActivityRecency } from './activity-recency.service.js';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';

export type MoveActivitiesToWorkspaceInput = {
  activityIds: string[];
  targetWorkspaceId: string;
  activityTypeId: string;
  statusId: string;
  /** When set (single-activity moves), retain/set parent after validation. Null/undefined clears. */
  parentId?: string | null;
  actorId: string;
  actorRole: string | undefined;
};

export type MoveActivitiesToWorkspaceResult = {
  moved: Array<{
    id: string;
    key: string;
    previousKey: string;
    previousWorkspaceId: string;
    workspaceId: string;
    clearedParent: boolean;
    clearedChildren: number;
  }>;
};

async function assertTypeInTargetScheme(workspaceId: string, activityTypeId: string): Promise<void> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (!workspace?.activityTypeSchemeId) {
    throw new WorkspaceAuthzError('Target workspace has no activity type scheme', 400);
  }
  const assignment = await prisma.activityTypeSchemeAssignment.findFirst({
    where: {
      typeId: activityTypeId,
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
    },
    select: { id: true },
  });
  if (!assignment) {
    throw new WorkspaceAuthzError('Activity type is not in the target workspace type scheme', 400);
  }
}

async function assertStatusInTargetFlow(
  workspaceId: string,
  activityTypeId: string,
  statusId: string,
): Promise<void> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      activityFlowSchema: {
        select: {
          assignments: {
            where: { activityTypeId },
            select: {
              flow: { select: { latestPublishedVersionId: true } },
            },
          },
        },
      },
    },
  });
  const versionId = workspace?.activityFlowSchema?.assignments[0]?.flow?.latestPublishedVersionId;
  if (!versionId) {
    throw new WorkspaceAuthzError('Target workspace has no published workflow for that activity type', 400);
  }
  const node = await prisma.activityFlowNodeVersion.findFirst({
    where: { flowVersionId: versionId, statusId },
    select: { id: true },
  });
  if (!node) {
    throw new WorkspaceAuthzError('Status is not in the target workflow for that activity type', 400);
  }
}

export async function listMoveTargetWorkspaces(userId: string, globalRole: string | undefined) {
  const candidates = await prisma.workspace.findMany({
    where: { lifecycleStatus: 'ACTIVE' },
    select: { id: true, name: true, slug: true, type: true },
    orderBy: { name: 'asc' },
  });
  const out: Array<{ id: string; name: string; slug: string; type: string }> = [];
  for (const row of candidates) {
    if (await can(userId, globalRole, row.id, 'CREATE_ACTIVITIES')) {
      out.push(row);
    }
  }
  return out;
}

export async function moveActivitiesToWorkspace(
  input: MoveActivitiesToWorkspaceInput,
): Promise<MoveActivitiesToWorkspaceResult> {
  const ids = [...new Set(input.activityIds.filter(Boolean))];
  if (ids.length === 0) {
    throw new WorkspaceAuthzError('activityIds is required', 400);
  }
  if (!input.targetWorkspaceId || !input.activityTypeId || !input.statusId) {
    throw new WorkspaceAuthzError('targetWorkspaceId, activityTypeId, and statusId are required', 400);
  }

  await assertCan(input.actorId, input.actorRole, input.targetWorkspaceId, 'CREATE_ACTIVITIES', {
    directResource: true,
  });
  await assertTypeInTargetScheme(input.targetWorkspaceId, input.activityTypeId);
  await assertStatusInTargetFlow(input.targetWorkspaceId, input.activityTypeId, input.statusId);

  const target = await prisma.workspace.findUnique({
    where: { id: input.targetWorkspaceId },
    select: { id: true, slug: true, screenSchemeId: true },
  });
  if (!target) {
    throw new WorkspaceAuthzError('Target workspace not found', 404);
  }
  if (!target.screenSchemeId) {
    throw new WorkspaceAuthzError('Target workspace must have a Screen Scheme configured', 400);
  }

  const activities = await prisma.activity.findMany({
    where: { id: { in: ids }, archivedAt: null },
    select: {
      id: true,
      key: true,
      workspaceId: true,
      parentId: true,
      summary: true,
      description: true,
      activityTypeId: true,
      currentStatusId: true,
      assigneeId: true,
      _count: { select: { children: true } },
    },
  });
  if (activities.length !== ids.length) {
    throw new WorkspaceAuthzError('One or more activities were not found', 404);
  }

  for (const activity of activities) {
    await assertCan(input.actorId, input.actorRole, activity.workspaceId, 'EDIT_ACTIVITIES', {
      directResource: true,
    });
  }

  const requestedParentId =
    input.parentId === '' || input.parentId == null ? null : input.parentId;
  if (requestedParentId && ids.length !== 1) {
    throw new WorkspaceAuthzError('parentId is only supported when moving a single activity', 400);
  }
  if (requestedParentId) {
    if (requestedParentId === ids[0]) {
      throw new WorkspaceAuthzError('Invalid parent: cannot set parent to self', 400);
    }
    const { validateActivityParentAssignment } = await import('./cross-workspace-parent.validation.js');
    try {
      await validateActivityParentAssignment({
        childWorkspaceId: input.targetWorkspaceId,
        childActivityTypeId: input.activityTypeId,
        childActivityId: ids[0],
        parentActivityId: requestedParentId,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'CrossWorkspaceParentError') {
        const e = err as { statusCode?: number };
        const status: 400 | 403 | 404 =
          e.statusCode === 403 || e.statusCode === 404 ? e.statusCode : 400;
        throw new WorkspaceAuthzError(err.message, status);
      }
      throw err;
    }
  }

  const moved = await prisma.$transaction(async (tx) => {
    const results: MoveActivitiesToWorkspaceResult['moved'] = [];

    for (let i = 0; i < activities.length; i += 1) {
      const activity = activities[i];
      const previousKey = activity.key;
      const previousWorkspaceId = activity.workspaceId;
      const sameWorkspace = previousWorkspaceId === target.id;
      const nextParentId = ids.length === 1 ? requestedParentId : null;
      const clearedParent = Boolean(activity.parentId) && activity.parentId !== nextParentId && !nextParentId;
      const childCount = activity._count.children;

      if (childCount > 0) {
        await tx.activity.updateMany({
          where: { parentId: activity.id },
          data: { parentId: null },
        });
      }

      // Cross-workspace moves re-key and drop board/sprint/assignee membership.
      // Same-workspace moves remap type/status in place (keep key + assignee).
      if (!sameWorkspace) {
        await tx.sprintActivity.deleteMany({ where: { activityId: activity.id } });
      }

      const nextKey = sameWorkspace
        ? previousKey
        : await allocateNextActivityKey(tx, target.slug, target.id);
      const excerpt = buildActivityExcerpt(activity.description);

      await tx.activity.update({
        where: { id: activity.id },
        data: {
          workspaceId: target.id,
          key: nextKey,
          activityTypeId: input.activityTypeId,
          currentStatusId: input.statusId,
          parentId: nextParentId,
          ...(sameWorkspace ? {} : { assigneeId: null }),
          descriptionSearchExcerpt: excerpt,
        },
      });

      await createActivityEvent(tx, {
        activityId: activity.id,
        actorId: input.actorId,
        type: ActivityEventType.FIELD_CHANGED,
        fieldKey: sameWorkspace ? 'activityTypeId' : 'workspaceId',
        fromValue: sameWorkspace
          ? { activityTypeId: activity.activityTypeId, key: previousKey }
          : { workspaceId: previousWorkspaceId, key: previousKey },
        toValue: sameWorkspace
          ? { activityTypeId: input.activityTypeId, statusId: input.statusId, key: nextKey }
          : { workspaceId: target.id, key: nextKey },
        meta: {
          activityTypeId: input.activityTypeId,
          statusId: input.statusId,
          parentId: nextParentId,
          clearedParent,
          clearedChildren: childCount,
          clearedAssignee: sameWorkspace ? false : Boolean(activity.assigneeId),
          reason: sameWorkspace ? 'move-remap-type-status' : 'move-to-workspace',
          sameWorkspace,
        },
      });

      if (activity.currentStatusId !== input.statusId) {
        await createActivityEvent(tx, {
          activityId: activity.id,
          actorId: input.actorId,
          type: ActivityEventType.STATUS_CHANGED,
          fieldKey: 'currentStatusId',
          fromValue: activity.currentStatusId,
          toValue: input.statusId,
          meta: { reason: sameWorkspace ? 'move-remap-type-status' : 'move-to-workspace' },
        });
      }

      if (!sameWorkspace && activity.assigneeId) {
        await createActivityEvent(tx, {
          activityId: activity.id,
          actorId: input.actorId,
          type: ActivityEventType.ASSIGNEE_CHANGED,
          fieldKey: 'assigneeId',
          fromValue: activity.assigneeId,
          toValue: null,
          meta: { reason: 'move-to-workspace' },
        });
      }

      results.push({
        id: activity.id,
        key: nextKey,
        previousKey,
        previousWorkspaceId,
        workspaceId: target.id,
        clearedParent,
        clearedChildren: childCount,
      });
    }

    return results;
  });

  for (const row of moved) {
    await touchActivityRecency(prisma, row.id, ActivityRecencyType.UPDATED);
  }

  return { moved };
}
