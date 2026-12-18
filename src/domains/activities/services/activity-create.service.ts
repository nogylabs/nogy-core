import { ActivityEventType, Prisma } from '@prisma/client';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';
import { createActivityEvent } from './activity-events.service.js';
import { emitActivityCreated } from '../../notifications/activity-notification-emitters.js';
import { allocateNextActivityKey } from './activity-key-allocation.service.js';
import { allocateRoutedIdentity } from '../../../platform/routing/route-code.js';
import { nowMs, recordCreateTxSpan } from './activity-create-tx-timing.js';
import { resolveCreateDefaults } from './time-tracking/estimate-rollup.service.js';

export { allocateNextActivityKey } from './activity-key-allocation.service.js';
export {
  isCreateTxSpansEnabled,
  timedPrismaTransaction,
  flushCreateTxSpanSummary,
  resetCreateTxSpans,
} from './activity-create-tx-timing.js';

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
  thirdPartySharingAcceptedAt?: Date | null;
  actorUserId: string;
  customFields?: ActivityCustomFieldInput[];
};

/** P9 / restored: relation hydration inside the create transaction. */
export const activityCreateInclude = {
  activityType: { select: { key: true, name: true, icon: true, color: true } },
  currentStatus: { select: { key: true, name: true, color: true, category: true } },
  reporter: { select: { id: true, email: true, fullName: true } },
  assignee: { select: { id: true, email: true, fullName: true } },
} satisfies Prisma.ActivityInclude;

/**
 * NG-734-P9 create path: allocate counter + insert Activity (+ fields/events/outbox)
 * in the same interactive transaction. Optional spans when NOGY_CREATE_TX_SPANS=1.
 */
export async function createActivityRecord(tx: Prisma.TransactionClient, input: CreateActivityRecordInput) {
  const callbackStart = nowMs();
  recordCreateTxSpan('tx_callback_start_to_counter_start', 0);

  const key = await allocateNextActivityKey(tx, input.workspaceSlug, input.workspaceId);
  const afterAllocate = nowMs();
  recordCreateTxSpan('counter_update_wait_exec', afterAllocate - callbackStart);
  let t = afterAllocate;

  const timeDefaults = await resolveCreateDefaults({
    workspaceId: input.workspaceId,
    activityTypeId: input.activityTypeId,
  });

  const routed = await allocateRoutedIdentity(tx.activity);
  const created = await tx.activity.create({
    data: {
      id: routed.id,
      routeCode: routed.routeCode,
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
      thirdPartySharingAcceptedAt: input.thirdPartySharingAcceptedAt ?? undefined,
      estimateMode: timeDefaults.estimateMode,
      estimateMinutes: timeDefaults.estimateMinutes,
      trackingMode: timeDefaults.trackingMode,
      effectiveEstimateMinutes: timeDefaults.estimateMode === 'MANUAL' ? timeDefaults.estimateMinutes : null,
    },
    include: activityCreateInclude,
  });

  const afterCreate = nowMs();
  recordCreateTxSpan('post_allocate_to_activity_create_done', afterCreate - t);
  t = afterCreate;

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

  const afterFields = nowMs();
  recordCreateTxSpan('activity_to_custom_fields_done', afterFields - t);
  t = afterFields;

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

  const afterEvents = nowMs();
  recordCreateTxSpan('fields_to_events_outbox_done', afterEvents - t);
  recordCreateTxSpan('post_allocate_to_callback_end', afterEvents - afterAllocate);

  return created;
}
