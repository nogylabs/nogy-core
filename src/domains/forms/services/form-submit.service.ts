import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { emitPendingDomainEvent } from '../../notifications/domain-event.service.js';
import {
  createActivityRecord,
  type ActivityCustomFieldInput,
} from '../../activities/services/activity-create.service.js';
import { getHighestRank } from '../../activities/lib/rank.js';
import { isDoneStatus } from '../../activities/services/activity-events.service.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../../activities/services/resolve-initial-activity-status.service.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import type { GlobalRole } from '@prisma/client';
import {
  assertFormDependenciesForSubmit,
  FormDependencyError,
  isEligibleForPermission,
} from './form-dependency.service.js';
import { findValidPreview } from './form-preview.service.js';
import { isPubliclySubmittable } from './form-publish.service.js';
import { disablePublishedForm } from './form-dependency-disable.service.js';
import { DEFAULT_CONFIRMATION_BODY } from './form-message-defaults.js';

export class FormSubmitError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'FormSubmitError';
  }
}

type Submitter = { userId: string; email: string | null; globalRole: string } | null;

type SubmitInput = {
  code: string;
  configVersion: number;
  previewToken?: string;
  idempotencyKey: string;
  summary: string;
  externalEmail?: string;
  privacyAccepted?: boolean;
  thirdPartySharingAccepted?: boolean;
  registerAccount?: boolean;
  values?: Record<string, unknown>;
  submitter: Submitter;
};

const formInclude = {
  fields: {
    orderBy: { position: 'asc' as const },
    include: {
      field: { select: { id: true, key: true, type: true, name: true } },
      options: { orderBy: { position: 'asc' as const }, select: { optionId: true, option: { select: { id: true, label: true } } } },
    },
  },
  workspace: { select: { id: true, slug: true } },
};

const NO_REPORTER_INTERNAL =
  "You can't submit this form because you don't have permission to create activities in this workspace, and the form has no default reporter. Ask the form owner to set a default reporter.";

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function asCustomField(type: string, fieldId: string, raw: unknown, allowed: Set<string>): ActivityCustomFieldInput {
  if (type === 'TEXT') return { fieldId, stringValue: raw == null ? null : String(raw) };
  if (type === 'TEXTAREA') return { fieldId, textValue: raw == null ? null : String(raw) };
  if (type === 'NUMBER') {
    if (raw == null || raw === '') return { fieldId, numberValue: null };
    const parsed = Number(raw);
    if (Number.isNaN(parsed)) throw new FormSubmitError(400, 'Invalid number');
    return { fieldId, numberValue: parsed };
  }
  if (type === 'TOGGLE') return { fieldId, boolValue: Boolean(raw) };
  if (type === 'DATE') {
    if (raw == null || raw === '') return { fieldId, dateValue: null };
    const date = new Date(String(raw));
    if (Number.isNaN(date.getTime())) throw new FormSubmitError(400, 'Invalid date');
    return { fieldId, dateValue: date };
  }
  if (type === 'SINGLE_SELECT') {
    const optionId = raw == null || raw === '' ? null : String(raw);
    if (optionId && !allowed.has(optionId)) throw new FormSubmitError(400, 'Option is not allowed');
    return { fieldId, optionId };
  }
  if (type === 'MULTI_SELECT') {
    const ids = Array.isArray(raw) ? raw.map(String) : [];
    if (ids.some((id) => !allowed.has(id))) throw new FormSubmitError(400, 'Option is not allowed');
    return { fieldId, multiOptionIds: ids };
  }
  throw new FormSubmitError(400, 'Unsupported field');
}

export async function submitForm(input: SubmitInput): Promise<{ submitted: true }> {
  try {
    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "ActivityForm" WHERE code = ${input.code} FOR UPDATE
      `;
      if (locked.length === 0) throw new FormSubmitError(404, 'Form not found');

      const form = await tx.activityForm.findUnique({ where: { code: input.code }, include: formInclude });
      if (!form) throw new FormSubmitError(404, 'Form not found');

      const preview = await findValidPreview(form.id, input.previewToken);
      if (!isPubliclySubmittable(form.status, Boolean(preview))) {
        throw new FormSubmitError(form.status === 'DISABLED' || form.status === 'DRAFT' ? 409 : 404, 'This form is unavailable');
      }
      if (form.access === 'INTERNAL' && !input.submitter) {
        throw new FormSubmitError(401, 'Sign in to submit this form');
      }
      if (form.configVersion !== input.configVersion) {
        throw new FormSubmitError(409, 'This form changed. Refresh and try again.');
      }
      const existing = await tx.activityFormSubmission.findUnique({
        where: { formId_idempotencyKey: { formId: form.id, idempotencyKey: input.idempotencyKey } },
        select: { id: true },
      });
      if (existing) return;

      const email = input.submitter?.email
        ? normalizeEmail(input.submitter.email)
        : normalizeEmail(input.externalEmail ?? '');
      if (!email || !email.includes('@')) throw new FormSubmitError(400, 'A valid email is required');

      if (!form.allowRepeatSubmissions) {
        const guard = await tx.activityFormSubmissionEmailGuard.findUnique({
          where: { formId_normalizedEmail: { formId: form.id, normalizedEmail: email } },
          select: { id: true },
        });
        if (guard) return;
      }

      await assertFormDependenciesForSubmit(tx, form);

      let creatorId: string;
      let reporterId: string;

      if (form.access === 'PUBLIC') {
        creatorId = form.defaultCreatorUserId!;
        reporterId = form.defaultCreatorUserId!;
      } else {
        let resolved: string | null = null;
        if (input.submitter) {
          const submitterCanCreate = await can(
            input.submitter.userId,
            input.submitter.globalRole as GlobalRole,
            form.workspaceId,
            'CREATE_ACTIVITIES',
          );
          if (submitterCanCreate) resolved = input.submitter.userId;
        }
        if (!resolved && form.defaultCreatorUserId) {
          const defaultOk = await isEligibleForPermission(
            tx,
            form.workspaceId,
            form.defaultCreatorUserId,
            'CREATE_ACTIVITIES',
          );
          if (defaultOk) resolved = form.defaultCreatorUserId;
        }
        if (!resolved) throw new FormSubmitError(403, NO_REPORTER_INTERNAL);
        creatorId = resolved;
        reporterId = resolved;
      }

      let assigneeId: string | null = null;
      if (form.defaultAssigneeUserId) {
        const assigneeOk = await isEligibleForPermission(
          tx,
          form.workspaceId,
          form.defaultAssigneeUserId,
          'ASSIGNABLE_USER',
        );
        if (assigneeOk) {
          assigneeId = form.defaultAssigneeUserId;
        } else {
          console.warn(`form ${form.code}: default assignee no longer assignable; created unassigned`);
        }
      }

      const values = input.values ?? {};
      let summary = input.summary.trim();
      let descriptionBody = '';
      const customFields: ActivityCustomFieldInput[] = [];
      for (const row of form.fields) {
        if (row.field.key === 'SUMMARY') {
          const fromValues = values[row.fieldId];
          if (typeof fromValues === 'string' && fromValues.trim()) summary = fromValues.trim();
          if (!summary) throw new FormSubmitError(400, 'Summary is required');
          continue;
        }
        if (row.field.key === 'DESCRIPTION') {
          const text = typeof values[row.fieldId] === 'string' ? String(values[row.fieldId]).trim() : '';
          if (row.required && !text) throw new FormSubmitError(400, `${row.field.name} is required`);
          descriptionBody = text;
          continue;
        }
        const raw = values[row.fieldId];
        const missing = raw == null || raw === '' || (Array.isArray(raw) && raw.length === 0);
        if (row.required && missing) throw new FormSubmitError(400, `${row.field.name} is required`);
        if (missing) continue;
        const allowed = new Set(row.options.map((option) => option.optionId));
        customFields.push(asCustomField(row.field.type, row.fieldId, raw, allowed));
      }
      if (!summary) throw new FormSubmitError(400, 'Summary is required');

      if (form.access === 'PUBLIC' && form.allowRegistration && input.registerAccount === true && !input.submitter) {
        const existingUser = await tx.user.findFirst({ where: { email }, select: { id: true } });
        if (!existingUser) {
          await tx.user.create({
            data: {
              email,
              emailVerified: false,
              isAccountEnabled: false,
              origin: 'SELF_REGISTERED',
              globalRole: 'USER',
            },
          });
        }
      }

      const descriptionLines = [
        ...(descriptionBody ? [descriptionBody, ''] : []),
        '---',
        'Form submission metadata',
        `External Email: ${email}`,
      ];
      const sharingAccepted = form.access === 'PUBLIC' && input.thirdPartySharingAccepted === true;
      if (form.access === 'PUBLIC') {
        const parties = form.thirdPartySharingParties?.trim();
        const purpose = form.thirdPartySharingPurpose?.trim();
        descriptionLines.push(
          sharingAccepted
            ? parties && purpose
              ? `Third-party sharing consent: Accepted (${parties}; ${purpose})`
              : 'Third-party sharing consent: Accepted'
            : 'Third-party sharing consent: Not accepted',
        );
      }
      const description = descriptionLines.join('\n');

      const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
        workspaceId: form.workspaceId,
        activityTypeId: form.activityTypeId,
      });
      const todoStatus = await tx.activityStatus.findFirst({ where: { key: 'TODO' } });
      const status = resolvedInitial ?? todoStatus;
      if (!status) throw new FormSubmitError(500, 'Default status not found');

      const ranks = await tx.activity.findMany({
        where: { workspaceId: form.workspaceId },
        select: { rank: true },
        orderBy: { rank: 'desc' },
        take: 1,
      });
      const rank = getHighestRank(ranks.map((row) => row.rank).filter((value): value is string => Boolean(value)));

      const activity = await createActivityRecord(tx, {
        workspaceId: form.workspaceId,
        workspaceSlug: form.workspace.slug,
        activityTypeId: form.activityTypeId,
        summary,
        description,
        creatorId,
        reporterId,
        assigneeId,
        parentId: null,
        rank,
        startDate: null,
        dueDate: null,
        completedAt: isDoneStatus(status) ? new Date() : null,
        currentStatusId: status.id,
        statusSnapshot: status,
        tags: [`form${form.code}`],
        actorUserId: creatorId,
        customFields,
        formCode: form.code,
        externalEmail: email,
        privacyAcceptedAt: null,
        thirdPartySharingAcceptedAt: sharingAccepted ? new Date() : null,
      });

      await tx.activityFormSubmission.create({
        data: { formId: form.id, idempotencyKey: input.idempotencyKey, activityId: activity.id },
      });
      if (!form.allowRepeatSubmissions) {
        await tx.activityFormSubmissionEmailGuard.create({
          data: { formId: form.id, normalizedEmail: email, activityId: activity.id },
        });
      }

      const base = process.env.FRONTEND_URL || 'http://localhost:3003';
      const fullLink = `${base}/workspaces/${form.workspaceId}/activities/${activity.key}`;
      const body = (form.confirmationBody || DEFAULT_CONFIRMATION_BODY)
        .split('{{displayName}}').join(summary)
        .split('{{activityKey}}').join(activity.key);
      await emitPendingDomainEvent(tx, {
        type: 'FORM_SUBMISSION_CONFIRMATION',
        integrationEventId: input.idempotencyKey,
        workspaceId: form.workspaceId,
        activityId: activity.id,
        actorUserId: creatorId,
        dedupeKey: `form-confirm:${form.id}:${input.idempotencyKey}`,
        payload: {
          to: email,
          subject: form.name,
          text: body,
          fullLink,
        },
      });
    });
  } catch (error) {
    if (error instanceof FormSubmitError || error instanceof FormDependencyError) {
      if (error instanceof FormDependencyError) {
        await disablePublishedForm(input.code, error.message);
        throw new FormSubmitError(409, error.message);
      }
      throw error;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { submitted: true };
    }
    throw error;
  }
  return { submitted: true };
}
