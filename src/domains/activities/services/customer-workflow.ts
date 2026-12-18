import type { Activity, ActivityStatus, Prisma } from '@prisma/client';
import { buildCompletionEvents, createActivityEvent, isDoneStatus } from './activity-events.service.js';
import { syncSessionsOnStatusChange } from './time-tracking/work-session.service.js';
import { emitActivityCompleted, emitActivityStatusChange } from '../../notifications/activity-notification-emitters.js';

export async function workflowEdges(tx: Prisma.TransactionClient, workspaceId: string, activityTypeId: string) {
  const assignment = await tx.activityFlowAssignment.findFirst({
    where: { activityTypeId, flowSchema: { workspaces: { some: { id: workspaceId } } } },
    select: { flow: { select: { latestPublishedVersionId: true } } },
  });
  const versionId = assignment?.flow.latestPublishedVersionId;
  if (!versionId) return [];
  const version = await tx.activityFlowVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: { nodes: { include: { status: true } }, transitions: true },
  });
  const edges = [];
  for (const from of version.nodes) {
    if (!from.status) continue;
    for (const to of version.nodes) {
      if (!to.status || from.statusId === to.statusId) continue;
      const edge = version.transitions.find(e => e.fromNodeId === from.id && e.toNodeId === to.id);
      if (!edge && !to.isGlobalEntry) continue;
      edges.push({ id: edge?.id || from.id + '/' + to.id, from: from.status, to: to.status });
    }
  }
  return edges;
}

export async function applyCustomerStatus(tx: Prisma.TransactionClient, activityId: string, contactId: string,
  edge: Awaited<ReturnType<typeof workflowEdges>>[number]) {
  const activity = await tx.activity.findUniqueOrThrow({ where: { id: activityId } });
  const at = new Date();
  const completedAt = isDoneStatus(edge.to) ? activity.completedAt || at : null;
  const changed = await tx.activity.updateMany({
    where: { id: activityId, currentStatusId: edge.from.id, archivedAt: null, deletedAt: null },
    data: { currentStatusId: edge.to.id, completedAt, lastActivityAt: at, lastActivityType: 'STATUS' },
  });
  if (!changed.count) return false;
  await recordStatusChange(tx, activity, edge.from, edge.to, completedAt, null, {portalContactId:contactId});
  return true;
}

/** Record native effects for a status write inside its transaction. */
export async function recordStatusChange(tx:Prisma.TransactionClient,activity:Activity,from:ActivityStatus,to:ActivityStatus,
  completedAt:Date|null,actorId:string|null,meta?:{portalContactId:string}) {
  const activityId=activity.id;
  await syncSessionsOnStatusChange({tx,activityId,trackingMode:activity.trackingMode,fromCategory:from.category,toCategory:to.category});
  await createActivityEvent(tx,{activityId,type:'STATUS_CHANGED',fieldKey:'currentStatus',actorId,fromValue:from,toValue:to,meta});
  const snapshot={...activity,activityId,actorUserId:actorId};
  if (from.id!==to.id) await emitActivityStatusChange(tx,{...snapshot,fromStatusName:from.name,toStatusName:to.name});
  for (const event of buildCompletionEvents({activityId,actorId,previousCompletedAt:activity.completedAt,nextCompletedAt:completedAt})) {
    await createActivityEvent(tx,{...event,meta});
    if(event.type==='COMPLETED_SET') await emitActivityCompleted(tx,snapshot);
  }
}
