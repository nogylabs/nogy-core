import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getHighestRank } from '../../activities/lib/rank.js';
import { createActivityEvent, isDoneStatus } from '../../activities/services/activity-events.service.js';
import { emitActivityCreated } from '../../notifications/activity-notification-emitters.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../../activities/services/resolve-initial-activity-status.service.js';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';
import { allocateNextActivityKey } from '../../activities/services/activity-key-allocation.service.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';

export type OnboardingDeskActivityTypeKey = 'TASK' | 'SUB_TASK';

export type CreateOnboardingDeskTaskParams = {
  workspaceId: string;
  actorUserId: string;
  assigneeId: string;
  activityTypeKey?: OnboardingDeskActivityTypeKey;
  parentId?: string | null;
  summary: string;
  description?: string | null;
  tags?: string[] | null;
  startDate?: Date | null;
  dueDate?: Date | null;
  onboardingCatalogKey: string;
  onboardingCatalogVersion: number;
};

/**
 * Creates a TASK or SUB_TASK in the Onboarding Desk workspace with NG-099 catalog markers.
 */
export async function createOnboardingDeskTask(params: CreateOnboardingDeskTaskParams) {
  const {
    workspaceId,
    actorUserId,
    assigneeId,
    activityTypeKey = 'TASK',
    parentId = null,
    summary,
    description,
    tags,
    startDate,
    dueDate,
    onboardingCatalogKey,
    onboardingCatalogVersion,
  } = params;

  if (activityTypeKey === 'SUB_TASK' && !parentId) {
    throw new Error('SUB_TASK requires parentId');
  }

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

  const activityType = await prisma.activityType.findUnique({ where: { key: activityTypeKey } });
  if (!activityType) throw new Error(`${activityTypeKey} activity type not found`);

  const typeInScheme = await prisma.activityTypeSchemeAssignment.findFirst({
    where: {
      typeId: activityType.id,
      schemeLevel: { schemeId: workspace.activityTypeSchemeId },
    },
    orderBy: { schemeLevel: { level: 'asc' } },
  });
  if (!typeInScheme) {
    throw new Error(`${activityTypeKey} is not configured for this workspace type scheme`);
  }

  const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
    workspaceId,
    activityTypeId: activityType.id,
  });
  const todoStatus = await prisma.activityStatus.findFirst({ where: { key: 'TODO' } });
  const preferredStatusId = resolvedInitial?.id ?? todoStatus?.id;
  if (!preferredStatusId) throw new Error('Default activity status not found');
  const initialStatusRow =
    (await prisma.activityStatus.findUnique({ where: { id: preferredStatusId } })) ?? todoStatus;
  if (!initialStatusRow) throw new Error('Default activity status not found');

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
    const activityKey = await allocateNextActivityKey(tx, workspace.slug, workspaceId);
    const routed = await allocateRoutedIdentity(tx.activity);
    const row = await tx.activity.create({
      data: {
        id: routed.id,
        routeCode: routed.routeCode,
        key: activityKey,
        workspaceId,
        activityTypeId: activityType.id,
        currentStatusId: initialStatusRow.id,
        summary,
        description: description ?? null,
        descriptionSearchExcerpt: buildActivityExcerpt(description),
        creatorId: actorUserId,
        reporterId: actorUserId,
        assigneeId,
        parentId: parentId ?? null,
        rank: newRank,
        completedAt,
        ...(startDate != null ? { startDate } : {}),
        ...(dueDate != null ? { dueDate } : {}),
        ...(Array.isArray(tags) && tags.length > 0 ? { tags } : {}),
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
