import { ActivityEventType, Prisma } from '@prisma/client';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';
import { createActivityEvent } from './activity-events.service.js';
import { emitActivityCreated } from '../../notifications/activity-notification-emitters.js';

type KeyClient = {
  activity: {
    findMany: (args: {
      where: { workspaceId: string };
      select: { key: true };
    }) => Promise<Array<{ key: string }>>;
  };
};

export async function allocateNextActivityKey(
  tx: KeyClient,
  workspaceSlug: string,
  workspaceId: string,
): Promise<string> {
  const rows = await tx.activity.findMany({
    where: { workspaceId },
    select: { key: true },
  });
  const prefix = `${workspaceSlug}-`;
  let max = 0;
  for (const row of rows) {
    if (!row.key.startsWith(prefix)) continue;
    const seq = Number.parseInt(row.key.slice(prefix.length), 10);
    if (!Number.isNaN(seq) && seq > max) max = seq;
  }
  return `${workspaceSlug}-${max + 1}`;
}

export type ActivityCustomFieldInput = {
  fieldId: string;
  stringValue?: string | null;
  textValue?: string | null;
  numberValue?: number | null;
  boolValue?: boolean | null;
  dateValue?: Date | null;
  dateTimeValue?: Date | null;
  urlValue?: string | null;
  optionId?: string | null;
  userId?: string | null;
  multiOptionIds?: string[];
  multiUserIds?: string[];
};

export type CreateActivityRecordInput = {
  workspaceId: string;
  workspaceSlug: string;
  activityTypeId: string;
  summary: string;
  description: string | null;
  creatorId: string;
  reporterId: string;
  assigneeId: string | null;
  parentId: string | null;
  rank: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
  currentStatusId: string;
  statusSnapshot: unknown;
  tags?: Prisma.InputJsonValue;
  priorityOptionId?: string | null;
  externalSource?: string | null;
  externalRequestId?: string | null;
  formCode?: string | null;
  externalEmail?: string | null;
  privacyAcceptedAt?: Date | null;
  actorUserId: string;
  customFields?: ActivityCustomFieldInput[];
};

const activityCreateInclude = {
  activityType: { select: { key: true, name: true, icon: true, color: true } },
  currentStatus: { select: { key: true, name: true, color: true, category: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
} satisfies Prisma.ActivityInclude;

export async function createActivityRecord(tx: Prisma.TransactionClient, input: CreateActivityRecordInput) {
  const key = await allocateNextActivityKey(tx, input.workspaceSlug, input.workspaceId);
  const created = await tx.activity.create({
    data: {
      key,
      workspaceId: input.workspaceId,
      activityTypeId: input.activityTypeId,
      currentStatusId: input.currentStatusId,
      summary: input.summary,
      description: input.description,
      descriptionSearchExcerpt: buildActivityExcerpt(input.description),
      creatorId: input.creatorId,
      reporterId: input.reporterId,
      assigneeId: input.assigneeId,
      parentId: input.parentId,
      rank: input.rank,
      startDate: input.startDate,
      dueDate: input.dueDate,
      completedAt: input.completedAt,
      tags: input.tags,
      priorityOptionId: input.priorityOptionId ?? undefined,
      externalSource: input.externalSource ?? undefined,
      externalRequestId: input.externalRequestId ?? undefined,
      formCode: input.formCode ?? undefined,
      externalEmail: input.externalEmail ?? undefined,
      privacyAcceptedAt: input.privacyAcceptedAt ?? undefined,
    },
    include: activityCreateInclude,
  });

  for (const cf of input.customFields ?? []) {
    const fieldValue = await tx.activityFieldValue.create({
      data: {
        activityId: created.id,
        fieldId: cf.fieldId,
        stringValue: cf.stringValue ?? null,
        textValue: cf.textValue ?? null,
        numberValue: cf.numberValue ?? null,
        boolValue: cf.boolValue ?? null,
        dateValue: cf.dateValue ?? null,
        dateTimeValue: cf.dateTimeValue ?? null,
        urlValue: cf.urlValue ?? null,
        optionId: cf.optionId ?? null,
        userId: cf.userId ?? null,
      },
    });
    if (cf.multiOptionIds?.length) {
      for (let i = 0; i < cf.multiOptionIds.length; i += 1) {
        await tx.activityFieldOptionValue.create({
          data: { valueId: fieldValue.id, optionId: cf.multiOptionIds[i], orderIndex: i },
        });
      }
    }
    if (cf.multiUserIds?.length) {
      for (const uid of cf.multiUserIds) {
        await tx.activityFieldUserValue.create({
          data: { valueId: fieldValue.id, userId: uid },
        });
      }
    }
  }

  await createActivityEvent(tx, {
    activityId: created.id,
    type: ActivityEventType.CREATED,
    actorId: input.actorUserId,
    toValue: input.statusSnapshot,
    meta: { key: created.key },
  });

  await emitActivityCreated(tx, {
    activityId: created.id,
    workspaceId: input.workspaceId,
    key: created.key,
    summary: created.summary,
    reporterId: input.reporterId,
    assigneeId: created.assigneeId,
    actorUserId: input.actorUserId,
  });

  return created;
}
