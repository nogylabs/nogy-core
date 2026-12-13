import { Prisma, type GlobalRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import type { PermissionKey } from '../../../platform/authz/workspace-authz.types.js';

const ALLOWED_TYPES = new Set([
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'DATE',
  'TOGGLE',
  'SINGLE_SELECT',
  'MULTI_SELECT',
]);

export class FormDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormDependencyError';
  }
}

export async function screenFieldIds(workspaceId: string, activityTypeId: string): Promise<Set<string>> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { screenSchemeId: true },
  });
  if (!workspace?.screenSchemeId) return new Set();
  const assignment = await prisma.screenAssignment.findFirst({
    where: { screenSchemeId: workspace.screenSchemeId, activityTypeId },
    select: { screen: { select: { fields: { select: { fieldId: true } } } } },
  });
  return new Set(assignment?.screen.fields.map((row) => row.fieldId) ?? []);
}

type FormForCheck = {
  workspaceId: string;
  activityTypeId: string;
  access?: 'INTERNAL' | 'PUBLIC';
  defaultCreatorUserId: string | null;
  defaultAssigneeUserId?: string | null;
  fields: Array<{
    fieldId: string;
    required: boolean;
    field: { key: string; type: string };
    options: Array<{ optionId: string }>;
  }>;
};

async function assertEligibleUser(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  permission: PermissionKey,
  message: string,
): Promise<void> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { lifecycleStatus: true, isAccountEnabled: true, globalRole: true },
  });
  const membership = await tx.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { id: true },
  });
  const workspace = await tx.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true },
  });
  const isMember = Boolean(membership) || workspace?.ownerUserId === userId;
  if (!user || user.lifecycleStatus !== 'ACTIVE' || !user.isAccountEnabled || !isMember) {
    throw new FormDependencyError(message);
  }
  const allowed = await can(userId, user.globalRole as GlobalRole, workspaceId, permission);
  if (!allowed) throw new FormDependencyError(message);
}

/** Soft eligibility for submit-time assignee (does not throw). */
export async function isEligibleForPermission(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  permission: PermissionKey,
): Promise<boolean> {
  try {
    await assertEligibleUser(tx, workspaceId, userId, permission, 'ineligible');
    return true;
  } catch {
    return false;
  }
}

async function assertFieldDependencies(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
  const onScreen = await screenFieldIds(form.workspaceId, form.activityTypeId);
  for (const row of form.fields) {
    if (row.field.key === 'SUMMARY') continue;
    const isDescription = row.field.key === 'DESCRIPTION';
    if (!isDescription && !ALLOWED_TYPES.has(row.field.type)) {
      throw new FormDependencyError(`Field ${row.field.key} is not supported on a form`);
    }
    if (!onScreen.has(row.fieldId)) {
      throw new FormDependencyError(`Field ${row.field.key} is no longer on the Activity Type screen`);
    }
    if ((row.field.type === 'SINGLE_SELECT' || row.field.type === 'MULTI_SELECT') && row.required && row.options.length === 0) {
      throw new FormDependencyError(`Required select ${row.field.key} has no options`);
    }
  }
}

async function assertReporterForPublish(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
  const access = form.access ?? 'INTERNAL';
  if (access === 'PUBLIC' && !form.defaultCreatorUserId) {
    throw new FormDependencyError('Default reporter is required for a public form');
  }
  if (!form.defaultCreatorUserId) return;
  await assertEligibleUser(
    tx,
    form.workspaceId,
    form.defaultCreatorUserId,
    'CREATE_ACTIVITIES',
    'Default reporter is not an active workspace member who can create activities',
  );
}

async function assertAssigneeForPublish(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
  if (!form.defaultAssigneeUserId) return;
  await assertEligibleUser(
    tx,
    form.workspaceId,
    form.defaultAssigneeUserId,
    'ASSIGNABLE_USER',
    "Default assignee can't be assigned activities in this workspace",
  );
}

/** Full publish-time checks (reporter + assignee). */
export async function assertFormDependencies(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
  await assertFieldDependencies(tx, form);
  await assertReporterForPublish(tx, form);
  await assertAssigneeForPublish(tx, form);
}

/**
 * Submit-time checks: fields + public reporter eligibility.
 * Skips assignee and internal-reporter-required so stale values never disable the form.
 */
export async function assertFormDependenciesForSubmit(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
  await assertFieldDependencies(tx, form);
  const access = form.access ?? 'INTERNAL';
  if (access === 'PUBLIC') {
    if (!form.defaultCreatorUserId) {
      throw new FormDependencyError('Default reporter is required for a public form');
    }
    await assertEligibleUser(
      tx,
      form.workspaceId,
      form.defaultCreatorUserId,
      'CREATE_ACTIVITIES',
      'Default reporter is not an active workspace member who can create activities',
    );
  } else if (form.defaultCreatorUserId) {
    // Optional internal reporter: only validate if set (stale → FormDependencyError disables form on public path only).
    // For internal, stale reporter is handled in submit resolution; skip hard fail here.
  }
}
