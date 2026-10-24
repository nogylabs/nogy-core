import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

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
  defaultCreatorUserId: string | null;
  fields: Array<{
    fieldId: string;
    required: boolean;
    field: { key: string; type: string };
    options: Array<{ optionId: string }>;
  }>;
};

export async function assertFormDependencies(tx: Prisma.TransactionClient, form: FormForCheck): Promise<void> {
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

  if (!form.defaultCreatorUserId) {
    throw new FormDependencyError('Default creator is missing');
  }
  const creator = await tx.user.findUnique({
    where: { id: form.defaultCreatorUserId },
    select: { lifecycleStatus: true, isAccountEnabled: true },
  });
  const membership = await tx.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: form.workspaceId, userId: form.defaultCreatorUserId } },
    select: { id: true },
  });
  const workspace = await tx.workspace.findUnique({
    where: { id: form.workspaceId },
    select: { ownerUserId: true },
  });
  const isMember = Boolean(membership) || workspace?.ownerUserId === form.defaultCreatorUserId;
  if (!creator || creator.lifecycleStatus !== 'ACTIVE' || !creator.isAccountEnabled || !isMember) {
    throw new FormDependencyError('Default creator is not an active workspace member');
  }
}
