import type { Prisma } from '@prisma/client';
import { ActivityEventType } from '@prisma/client';
import { buildCompletionEvents, createActivityEvent, isDoneStatus } from '../services/activity-events.service.js';
import { emitActivityStatusChange } from '../../notifications/activity-notification-emitters.js';

export const AGENT_TASK_TYPE_KEY = 'AGENT_TASK';
export const STORY_TYPE_KEY = 'STORY';

const MOBA_FAILURE_STATUSES = new Set(['BUILD_FAILED', 'RELEASE_FAILED']);
const MOBA_IN_PROGRESS_STATUSES = new Set(['IMPLEMENTING', 'READY_FOR_REVIEW', 'READY_TO_RELEASE']);
const MOBA_REVIEW_READY_STATUSES = new Set(['DONE', 'READY_FOR_REVIEW', 'READY_TO_RELEASE']);

export type ParentStoryTargetStatusKey = 'BLOCKED' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';

export type ParentStoryPropagationResult = {
  statusKey: ParentStoryTargetStatusKey | null;
  blockingChildKey?: string;
};

/** Pure rule engine — NGF-080 parent Story propagation from Agent Task children. */
export function computeParentStoryStatusFromAgentTaskChildren(
  childRows: Array<{ key: string; statusKey: string }>,
): ParentStoryPropagationResult {
  if (childRows.length === 0) return { statusKey: null };

  const failedChild = childRows.find((row) => MOBA_FAILURE_STATUSES.has(row.statusKey));
  if (failedChild) {
    return { statusKey: 'BLOCKED', blockingChildKey: failedChild.key };
  }

  if (childRows.every((row) => row.statusKey === 'DONE')) {
    return { statusKey: 'DONE' };
  }

  if (
    childRows.every((row) => MOBA_REVIEW_READY_STATUSES.has(row.statusKey)) &&
    childRows.some((row) => row.statusKey === 'READY_FOR_REVIEW' || row.statusKey === 'READY_TO_RELEASE')
  ) {
    return { statusKey: 'IN_REVIEW' };
  }

  if (childRows.some((row) => MOBA_IN_PROGRESS_STATUSES.has(row.statusKey))) {
    return { statusKey: 'IN_PROGRESS' };
  }

  return { statusKey: null };
}

type PropagateInput = {
  childActivityId: string;
  actorUserId: string;
};

export async function propagateParentStoryStatusFromAgentTask(
  tx: Prisma.TransactionClient,
  input: PropagateInput,
): Promise<void> {
  const child = await tx.activity.findUnique({
    where: { id: input.childActivityId },
    select: {
      id: true,
      key: true,
      parentId: true,
      activityType: { select: { key: true } },
    },
  });
  if (!child?.parentId || child.activityType.key !== AGENT_TASK_TYPE_KEY) return;

  const parent = await tx.activity.findUnique({
    where: { id: child.parentId },
    select: {
      id: true,
      key: true,
      workspaceId: true,
      summary: true,
      reporterId: true,
      assigneeId: true,
      completedAt: true,
      currentStatusId: true,
      currentStatus: { select: { id: true, key: true, name: true } },
      activityType: { select: { key: true } },
    },
  });
  if (!parent || parent.activityType.key !== STORY_TYPE_KEY) return;

  const agentChildren = await tx.activity.findMany({
    where: {
      parentId: parent.id,
      archivedAt: null,
      activityType: { key: AGENT_TASK_TYPE_KEY },
    },
    select: {
      key: true,
      currentStatus: { select: { key: true } },
    },
  });

  const computed = computeParentStoryStatusFromAgentTaskChildren(
    agentChildren.map((row) => ({ key: row.key, statusKey: row.currentStatus.key })),
  );
  if (!computed.statusKey) return;

  const targetStatus = await tx.activityStatus.findUnique({ where: { key: computed.statusKey } });
  if (!targetStatus || targetStatus.id === parent.currentStatusId) return;

  const nextCompletedAt = isDoneStatus(targetStatus) ? parent.completedAt || new Date() : null;

  await tx.activity.update({
    where: { id: parent.id },
    data: { currentStatusId: targetStatus.id, completedAt: nextCompletedAt },
  });

  await createActivityEvent(tx, {
    activityId: parent.id,
    type: ActivityEventType.STATUS_CHANGED,
    actorId: input.actorUserId,
    fieldKey: 'currentStatus',
    fromValue: parent.currentStatus,
    toValue: targetStatus,
  });

  await emitActivityStatusChange(tx, {
    activityId: parent.id,
    workspaceId: parent.workspaceId,
    key: parent.key,
    summary: parent.summary,
    reporterId: parent.reporterId,
    assigneeId: parent.assigneeId,
    actorUserId: input.actorUserId,
    fromStatusName: parent.currentStatus.name,
    toStatusName: targetStatus.name,
  });

  const completionEvents = buildCompletionEvents({
    activityId: parent.id,
    actorId: input.actorUserId,
    previousCompletedAt: parent.completedAt,
    nextCompletedAt,
  });
  for (const completionEvent of completionEvents) {
    await createActivityEvent(tx, completionEvent);
  }

  if (computed.statusKey === 'BLOCKED' && computed.blockingChildKey) {
    await tx.activityComment.create({
      data: {
        activityId: parent.id,
        authorId: input.actorUserId,
        body: `Blocked by ${computed.blockingChildKey}`,
      },
    });
  }
}
