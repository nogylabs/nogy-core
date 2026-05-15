import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getHighestRank } from '../../activities/lib/rank.js';
import { createActivityEvent, isDoneStatus } from '../../activities/services/activity-events.service.js';
import { emitActivityCreated } from '../../notifications/activity-notification-emitters.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../../activities/services/resolve-initial-activity-status.service.js';

export type CreateOnboardingDeskTaskParams = {
  workspaceId: string;
  actorUserId: string;
  assigneeId: string;
  summary: string;
  description?: string | null;
  onboardingCatalogKey: string;
  onboardingCatalogVersion: number;
};

/**
 * Creates a root-level TASK in the Onboarding Desk workspace with NG-099 catalog markers.
 */
export async function createOnboardingDeskTask(params: CreateOnboardingDeskTaskParams) {
  const { workspaceId, actorUserId, assigneeId, summary, description, onboardingCatalogKey, onboardingCatalogVersion } =
    params;

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      slug: true,
      screenSchemeId: true,
      activityTypeSchemeId: true,
      _count: { select: { activities: true } },
    },
  });
  if (!workspace?.screenSchemeId || !workspace.activityTypeSchemeId) {
    throw new Error('Onboarding workspace is missing screen or type scheme');
  }

  const taskType = await prisma.activityType.findUnique({ where: { key: 'TASK' } });
  if (!taskType) throw new Error('TASK activity type not found');

  const typeInScheme = await prisma.activityTypeSchemeAssignment.findFirst({
    where: {
      typeId: taskType.id,
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
    },
    orderBy: { schemeLevel: { level: 'asc' } },
  });
  if (!typeInScheme) {
    throw new Error('TASK is not configured for this workspace type scheme');
  }

  const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
    workspaceId,
    activityTypeId: taskType.id,
  });
  const todoStatus = await prisma.activityStatus.findFirst({ where: { key: 'TODO' } });
  const preferredStatusId = resolvedInitial?.id ?? todoStatus?.id;
  if (!preferredStatusId) throw new Error('Default activity status not found');
  const initialStatusRow =
    (await prisma.activityStatus.findUnique({ where: { id: preferredStatusId } })) ?? todoStatus;
  if (!initialStatusRow) throw new Error('Default activity status not found');

  const sequence = workspace._count.activities + 1;
  const activityKey = `${workspace.slug}-${sequence}`;

  const existingActivities = await prisma.activity.findMany({
    where: { workspaceId },
    select: { rank: true },
    orderBy: { rank: 'desc' },
    take: 1,
  });
  const existingRanks = existingActivities.map((a) => a.rank).filter((r): r is string => r != null);
  const newRank = getHighestRank(existingRanks);
  const completedAt = isDoneStatus(initialStatusRow) ? new Date() : null;

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.activity.create({
      data: {
        key: activityKey,
        workspaceId,
        activityTypeId: taskType.id,
        currentStatusId: initialStatusRow.id,
        summary,
        description: description ?? null,
        creatorId: actorUserId,
        reporterId: actorUserId,
        assigneeId,
        parentId: null,
        rank: newRank,
        completedAt,
        onboardingCatalogKey,
        onboardingCatalogVersion,
        onboardingSource: 'onboarding',
      },
      include: {
        activityType: { select: { key: true, name: true, icon: true, color: true } },
        currentStatus: { select: { key: true, name: true, color: true, category: true } },
        reporter: { select: { id: true, email: true, fullName: true } },
        assignee: { select: { id: true, email: true, fullName: true } },
      },
    });

    await createActivityEvent(tx, {
      activityId: row.id,
      type: ActivityEventType.CREATED,
      actorId: actorUserId,
      toValue: initialStatusRow,
      meta: { key: row.key },
    });

    await emitActivityCreated(tx, {
      activityId: row.id,
      workspaceId,
      key: row.key,
      summary: row.summary,
      reporterId: row.reporterId,
      assigneeId: row.assigneeId,
      actorUserId,
    });

    return row;
  });

  return created;
}
