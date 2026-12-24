import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { enrichActivityShallowUsers } from '../../identity/user-avatar-enrichment.service.js';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';
import {
  assertPriorityOptionInEffectiveScheme,
  getDefaultPriorityOptionForWorkspace,
} from '../../priorities/priority-scheme.service.js';
import { createActivityEvent } from './activity-events.service.js';
import { emitActivityAssigned } from '../../notifications/activity-notification-emitters.js';
import {
  commitMentionSideEffects,
  MentionValidationError,
} from '../../mentions/services/mention-commit.service.js';
import { applyActivityTypeChange } from './activity-type-change.service.js';
import {
  getAllowlistedActivityFieldChanges,
  hasAllowlistedActivityFieldChange,
} from '../../../platform/events/activity-updated-allowlist.js';
import { emitPlatformActivityUpdated } from '../../../platform/events/platform-product-event-emitters.js';
import { touchActivityRecency } from './activity-recency.service.js';
import {
  freeTextMultiSelectTokens,
  isCatalogueMultiKey,
  MultiSelectValidationError,
  resolveWriteMultiSelectOptionIds,
} from '../core/multi-select-value.js';

type Ok = { ok: true; activity: any };
type Err = {
  ok: false;
  status: 400 | 401 | 403 | 404 | 409 | 422 | 500;
  code:
    | 'AUTH_REQUIRED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'VALIDATION_ERROR'
    | 'INTERNAL_ERROR';
  message: string;
};

export type UpdateActivityFieldsSharedResult = Ok | Err;

/**
 * Shared UI-parity activity update implementation.
 *
 * IMPORTANT (NG-705): MCP must NOT invent a new mutation path — reuse this function.
 */
export async function updateActivityFieldsShared(params: {
  activityId: string;
  actorUserId: string;
  /** NGDEV-467 — required so every caller is authorized here too (defense in depth). */
  actorGlobalRole: string | undefined;
  /** Must match the Activity Edit UI payload shape (server-side patch). */
  patch: any;
}): Promise<UpdateActivityFieldsSharedResult> {
  const { activityId: id, actorUserId: actorId, actorGlobalRole, patch } = params;

  const {
    summary,
    description,
    assigneeId,
    reporterId,
    startDate,
    dueDate,
    tags,
    fieldUpdates,
    priorityOptionId,
    activityTypeId,
    currentStatusId: requestedStatusId,
  } = patch || {};

  const activity = await prisma.activity.findUnique({
    where: { id },
    include: {
      assignee: { select: { id: true, email: true, fullName: true } },
    },
  });
  if (!activity) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Activity not found' };
  }

  // NGDEV-467 / NGB-108: permission on the activity's own workspace, whatever route called us.
  const mayEdit = await can(actorId, actorGlobalRole, activity.workspaceId, 'EDIT_ACTIVITIES');
  if (!mayEdit) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Not allowed to edit this activity' };
  }
  if (
    patch?.assigneeId !== undefined &&
    (patch.assigneeId || null) !== (activity.assigneeId || null) &&
    !(await can(actorId, actorGlobalRole, activity.workspaceId, 'ASSIGN_ACTIVITIES'))
  ) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Not allowed to assign activities in this workspace' };
  }
  const changesStatus =
    patch?.currentStatusId !== undefined && patch.currentStatusId !== activity.currentStatusId;
  const changesType = patch?.activityTypeId !== undefined && patch.activityTypeId !== activity.activityTypeId;
  if (
    (changesStatus || changesType) &&
    !(await can(actorId, actorGlobalRole, activity.workspaceId, 'TRANSITION_ACTIVITIES'))
  ) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Not allowed to transition activities in this workspace' };
  }

  if (activityTypeId !== undefined && activityTypeId !== activity.activityTypeId) {
    const typeChange = await applyActivityTypeChange({
      activityId: id,
      targetActivityTypeId: activityTypeId,
      targetStatusId: requestedStatusId ?? null,
      actorId,
    });
    if (!typeChange.ok) {
      return { ok: false, status: typeChange.status as any, code: 'VALIDATION_ERROR', message: typeChange.error };
    }
    const refreshed = await prisma.activity.findUnique({
      where: { id },
      include: {
        assignee: { select: { id: true, email: true, fullName: true } },
        activityType: { select: { id: true, key: true, name: true, icon: true, color: true } },
        currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
      },
    });
    await enrichActivityShallowUsers(refreshed);
    return { ok: true, activity: refreshed };
  }

  if (activityTypeId !== undefined && requestedStatusId !== undefined) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'currentStatusId cannot be sent without changing activityTypeId',
    };
  }

  const coerceActivityPlanningDateTime = (input: unknown): Date | null | 'invalid' => {
    if (input == null || input === '') return null;
    if (input instanceof Date) return Number.isNaN(input.getTime()) ? 'invalid' : input;
    if (typeof input !== 'string') return 'invalid';
    const trimmed = input.trim();
    if (!trimmed) return null;
    const ymd = trimmed.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      const d = new Date(`${ymd}T00:00:00.000Z`);
      return Number.isNaN(d.getTime()) ? 'invalid' : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? 'invalid' : d;
  };

  const updateData: any = {};
  if (summary !== undefined) updateData.summary = summary;
  if (description !== undefined) {
    updateData.description = description;
    updateData.descriptionSearchExcerpt = buildActivityExcerpt(description);
  }
  if (assigneeId !== undefined) updateData.assigneeId = assigneeId || null;
  if (reporterId !== undefined) updateData.reporterId = reporterId;

  if (startDate !== undefined) {
    if (startDate === null || startDate === '') {
      updateData.startDate = null;
    } else {
      const c = coerceActivityPlanningDateTime(startDate);
      if (c === 'invalid') return { ok: false, status: 422, code: 'VALIDATION_ERROR', message: 'Invalid startDate' };
      updateData.startDate = c;
    }
  }
  if (dueDate !== undefined) {
    if (dueDate === null || dueDate === '') {
      updateData.dueDate = null;
    } else {
      const c = coerceActivityPlanningDateTime(dueDate);
      if (c === 'invalid') return { ok: false, status: 422, code: 'VALIDATION_ERROR', message: 'Invalid dueDate' };
      updateData.dueDate = c;
    }
  }

  if (tags !== undefined) updateData.tags = Array.isArray(tags) ? tags : [];

  if (priorityOptionId !== undefined) {
    if (priorityOptionId === null || priorityOptionId === '') {
      const def = await getDefaultPriorityOptionForWorkspace(activity.workspaceId);
      updateData.priorityOptionId = def?.id ?? null;
    } else if (typeof priorityOptionId === 'string') {
      const check = await assertPriorityOptionInEffectiveScheme(activity.workspaceId, priorityOptionId);
      if (!check.ok) return { ok: false, status: 422, code: 'VALIDATION_ERROR', message: check.message };
      updateData.priorityOptionId = priorityOptionId;
    } else {
      return { ok: false, status: 422, code: 'VALIDATION_ERROR', message: 'Invalid priorityOptionId' };
    }
  }

  const ymdFromPatch = (v: unknown): string | null => {
    if (v == null || v === '') return null;
    if (typeof v === 'string') {
      const s = v.length >= 10 ? v.slice(0, 10) : '';
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
    }
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
      return v.toISOString().slice(0, 10);
    }
    return null;
  };
  const effectiveStartYmd = startDate !== undefined ? ymdFromPatch(startDate) : ymdFromPatch(activity.startDate);
  const effectiveDueYmd = dueDate !== undefined ? ymdFromPatch(dueDate) : ymdFromPatch(activity.dueDate);
  if (effectiveStartYmd && effectiveDueYmd && effectiveDueYmd < effectiveStartYmd) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', message: 'Due date must be on or after start date' };
  }

  const shouldTrackAssignee = assigneeId !== undefined && (assigneeId || null) !== activity.assigneeId;
  const nextAssignee =
    shouldTrackAssignee && assigneeId
      ? await prisma.user.findUnique({ where: { id: assigneeId }, select: { id: true, email: true, fullName: true } })
      : null;

  const platformChangedFields: string[] = [];
  if (shouldTrackAssignee) platformChangedFields.push('assigneeId');
  if (priorityOptionId !== undefined && (priorityOptionId || null) !== activity.priorityOptionId) {
    platformChangedFields.push('priorityOptionId');
  }
  if (tags !== undefined) platformChangedFields.push('tags');

  try {
  await prisma.$transaction(async (tx) => {
    if (Object.keys(updateData).length > 0) {
      await tx.activity.update({ where: { id }, data: updateData });
    }

    if (description !== undefined && (description || null) !== (activity.description || null)) {
      await commitMentionSideEffects(tx, {
        sourceKind: 'ACTIVITY',
        sourceId: id,
        workspaceId: activity.workspaceId,
        parentActivityId: id,
        previousMarkdown: activity.description,
        nextMarkdown: description,
        actorUserId: actorId,
        actorGlobalRole,
      });
    }

    if (shouldTrackAssignee) {
      await createActivityEvent(tx, {
        activityId: id,
        type: ActivityEventType.ASSIGNEE_CHANGED,
        actorId,
        fieldKey: 'assigneeId',
        fromValue: activity.assignee,
        toValue: nextAssignee,
      });
      const nextAssigneeId = assigneeId ? assigneeId : null;
      await emitActivityAssigned(tx, {
        activityId: id,
        workspaceId: activity.workspaceId,
        key: activity.key,
        summary: activity.summary,
        reporterId: activity.reporterId,
        assigneeId: nextAssigneeId,
        actorUserId: actorId,
        previousAssigneeId: activity.assigneeId,
      });
    }

    if (tags !== undefined) {
      await createActivityEvent(tx, {
        activityId: id,
        type: ActivityEventType.FIELD_CHANGED,
        actorId,
        fieldKey: 'tags',
        fromValue: activity.tags || [],
        toValue: Array.isArray(tags) ? tags : [],
      });
    }

    if (fieldUpdates && typeof fieldUpdates === 'object') {
      /** NG-790 — VERSION writes that should cascade parent PRODUCT ids. */
      let versionIdsWritten: string[] | null = null;

      for (const [fieldId, value] of Object.entries(fieldUpdates)) {
        const field = await tx.fieldDefinition.findUnique({
          where: { id: fieldId },
          select: {
            key: true,
            name: true,
            type: true,
            options: { select: { id: true, key: true, label: true } },
          },
        });

        if (field?.key === 'PRIORITY' || field?.type === 'PRIORITY') {
          continue;
        }

        const fieldValue = await tx.activityFieldValue.findFirst({
          where: { activityId: id, fieldId },
        });

        const previousValue = fieldValue?.stringValue ?? fieldValue?.numberValue ?? fieldValue?.boolValue ?? null;

        const isCustomMulti = field?.type === 'MULTI_SELECT' && !isCatalogueMultiKey(field.key);
        if (isCustomMulti) {
          const options = field.options ?? [];
          const optionIds = options.length
            ? resolveWriteMultiSelectOptionIds(value, options)
            : [];
          const stringValue = options.length
            ? null
            : (() => {
                const tokens = freeTextMultiSelectTokens(value);
                return tokens.length ? JSON.stringify(tokens) : null;
              })();

          const stored = fieldValue
            ? await tx.activityFieldValue.update({
                where: { id: fieldValue.id },
                data: { stringValue, numberValue: null, boolValue: null },
              })
            : await tx.activityFieldValue.create({
                data: { activityId: id, fieldId, stringValue },
              });

          await tx.activityFieldOptionValue.deleteMany({ where: { valueId: stored.id } });
          for (let i = 0; i < optionIds.length; i += 1) {
            await tx.activityFieldOptionValue.create({
              data: { valueId: stored.id, optionId: optionIds[i], orderIndex: i },
            });
          }
          continue;
        }

        // Catalogue MULTI_SELECT stores JSON array of catalogue UUIDs in stringValue
        // (dual-read with legacy FieldOption multiOptions until remapped).
        const isCatalogueMulti = isCatalogueMultiKey(field?.key) && Array.isArray(value);
        const stringValue =
          typeof value === 'string'
            ? (value as string)
            : isCatalogueMulti
              ? JSON.stringify((value as unknown[]).map(String))
              : Array.isArray(value)
                ? JSON.stringify(value)
                : null;

        if (field?.key === 'VERSION' || field?.key === 'FIX_VERSION') {
          if (Array.isArray(value)) versionIdsWritten = value.map(String);
          else if (typeof value === 'string') {
            try {
              const parsed = JSON.parse(value);
              versionIdsWritten = Array.isArray(parsed) ? parsed.map(String) : [];
            } catch {
              versionIdsWritten = [];
            }
          } else {
            versionIdsWritten = [];
          }
        }

        if (fieldValue) {
          await tx.activityFieldValue.update({
            where: { id: fieldValue.id },
            data: {
              stringValue,
              numberValue: typeof value === 'number' ? (value as any) : null,
              boolValue: typeof value === 'boolean' ? (value as any) : null,
            },
          });
        } else {
          await tx.activityFieldValue.create({
            data: {
              activityId: id,
              fieldId,
              stringValue,
              numberValue: typeof value === 'number' ? (value as any) : null,
              boolValue: typeof value === 'boolean' ? (value as any) : null,
            },
          });
        }

        const fieldKey = field?.key || '';
        const trackField = fieldKey.toLowerCase().includes('priority') || fieldKey.toLowerCase() === 'tags';
        if (trackField && previousValue !== value) {
          await createActivityEvent(tx, {
            activityId: id,
            type: ActivityEventType.FIELD_CHANGED,
            actorId,
            fieldKey: fieldKey || fieldId,
            fromValue: previousValue,
            toValue: value,
            meta: { fieldName: field?.name || fieldId },
          });
        }
      }

      // NG-790 — when VERSION is set, merge parent productEntityId(s) into PRODUCT AFV.
      if (versionIdsWritten && versionIdsWritten.length) {
        const versions = await tx.productVersion.findMany({
          where: { id: { in: versionIdsWritten } },
          select: { productEntityId: true },
        });
        const productIds = [...new Set(versions.map((v) => v.productEntityId).filter(Boolean))];
        if (productIds.length) {
          const productField = await tx.fieldDefinition.findUnique({
            where: { key: 'PRODUCT' },
            select: { id: true },
          });
          if (productField) {
            const existing = await tx.activityFieldValue.findFirst({
              where: { activityId: id, fieldId: productField.id },
              select: { id: true, stringValue: true },
            });
            let merged = productIds.slice();
            if (existing?.stringValue) {
              try {
                const prev = JSON.parse(existing.stringValue);
                if (Array.isArray(prev)) {
                  merged = [...new Set([...prev.map(String), ...productIds])];
                }
              } catch {
                /* keep productIds */
              }
            }
            const nextValue = JSON.stringify(merged);
            if (existing) {
              await tx.activityFieldValue.update({
                where: { id: existing.id },
                data: { stringValue: nextValue },
              });
            } else {
              await tx.activityFieldValue.create({
                data: {
                  activityId: id,
                  fieldId: productField.id,
                  stringValue: nextValue,
                },
              });
            }
          }
        }
      }
    }

    const allowlisted = getAllowlistedActivityFieldChanges(platformChangedFields);
    if (hasAllowlistedActivityFieldChange(allowlisted)) {
      await emitPlatformActivityUpdated(tx, {
        activityId: id,
        workspaceId: activity.workspaceId,
        actorUserId: actorId,
        changedFields: allowlisted,
      });
    }

    const priorityChanged = priorityOptionId !== undefined && updateData.priorityOptionId !== activity.priorityOptionId;
    const userFacingChanged =
      summary !== undefined ||
      description !== undefined ||
      reporterId !== undefined ||
      tags !== undefined ||
      startDate !== undefined ||
      dueDate !== undefined;
    const recency = priorityChanged
      ? 'PRIORITY'
      : shouldTrackAssignee
        ? 'ASSIGNED'
        : userFacingChanged
          ? 'UPDATED'
          : null;
    if (recency) {
      await touchActivityRecency(tx, id, recency);
    }
  });
  } catch (error) {
    if (error instanceof MentionValidationError || error instanceof MultiSelectValidationError) {
      return { ok: false, status: error.status as 422, code: 'VALIDATION_ERROR', message: error.message };
    }
    throw error;
  }

  const updatedActivity = await prisma.activity.findUnique({
    where: { id },
    include: {
      activityType: { select: { key: true, name: true, icon: true, color: true } },
      currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
      priorityOption: { select: { id: true, key: true, name: true, color: true, weight: true } },
      reporter: { select: { id: true, email: true, fullName: true } },
      assignee: { select: { id: true, email: true, fullName: true } },
    },
  });
  await enrichActivityShallowUsers(updatedActivity);
  return { ok: true, activity: updatedActivity };
}

