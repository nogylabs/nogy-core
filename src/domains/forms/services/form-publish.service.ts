import { ActivityFormStatus } from '@prisma/client';
import { FormDependencyError, assertFormDependencies } from './form-dependency.service.js';

export class FormPublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormPublishError';
  }
}

type PublishForm = {
  name: string;
  access: 'INTERNAL' | 'PUBLIC';
  workspaceId: string;
  activityTypeId: string;
  defaultCreatorUserId: string | null;
  defaultAssigneeUserId?: string | null;
  thirdPartySharingEnabled?: boolean;
  thirdPartySharingParties?: string | null;
  thirdPartySharingPurpose?: string | null;
  fields: Array<{
    fieldId: string;
    required: boolean;
    field: { key: string; type: string };
    options: Array<{ optionId: string }>;
  }>;
};

export async function assertPublishable(
  tx: Parameters<typeof assertFormDependencies>[0],
  form: PublishForm,
): Promise<void> {
  if (!form.name.trim()) throw new FormPublishError('Form name is required');
  const keys = new Set(form.fields.map((row) => row.field.key));
  if (!keys.has('SUMMARY')) throw new FormPublishError('Summary is required');
  if (
    form.access === 'PUBLIC' &&
    form.thirdPartySharingEnabled &&
    (!form.thirdPartySharingParties?.trim() || !form.thirdPartySharingPurpose?.trim())
  ) {
    throw new FormPublishError('Third-party sharing requires parties and purpose');
  }
  try {
    await assertFormDependencies(tx, form);
  } catch (error) {
    if (error instanceof FormDependencyError) throw new FormPublishError(error.message);
    throw error;
  }
}

export function isPubliclySubmittable(status: ActivityFormStatus, hasPreview: boolean): boolean {
  if (status === 'PUBLISHED') return true;
  return hasPreview && (status === 'DRAFT' || status === 'DISABLED');
}
