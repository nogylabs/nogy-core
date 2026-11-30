import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertCanMutateManual } from '../../workspaces/services/workspace-config-edit-authz.service.js';
import { ConfigurationSaveConflictError } from '../../workspaces/services/workspace-config-edit.errors.js';

export type FieldSchemeFieldInput = {
  fieldId: string;
  required?: boolean;
  hidden?: boolean;
  orderIndex?: number;
};

export type SaveFieldSchemeConfigurationInput = {
  id: string;
  name?: string;
  description?: string | null;
  fields: FieldSchemeFieldInput[];
  expectedUpdatedAt: string;
  actor: { userId: string; globalRole?: string | null };
  workspaceId?: string;
};

function updatedAtMatches(current: Date, expectedUpdatedAt: string): boolean {
  const expectedMs = Date.parse(expectedUpdatedAt);
  if (Number.isNaN(expectedMs)) {
    return false;
  }
  return current.getTime() === expectedMs;
}

async function withRequiredSystemFields(fields: FieldSchemeFieldInput[]) {
  const systemFields = await prisma.fieldDefinition.findMany({
    where: { isSystem: true },
    select: { id: true, key: true },
  });

  const providedFieldIds = new Set(fields.map((f) => f.fieldId));
  const missingSystemFields = systemFields.filter((field) => !providedFieldIds.has(field.id));
  return [
    ...fields,
    ...missingSystemFields.map((field, index) => ({
      fieldId: field.id,
      required: field.key === 'SUMMARY',
      hidden: false,
      orderIndex: fields.length + index,
    })),
  ];
}

export async function saveFieldSchemeConfiguration(input: SaveFieldSchemeConfigurationInput) {
  const fieldsToSave = await withRequiredSystemFields(input.fields);

  return prisma.$transaction(async (tx) => {
    await assertCanMutateManual({
      kind: 'FIELD_SCHEME',
      id: input.id,
      workspaceId: input.workspaceId,
      actor: input.actor,
      operation: 'UPDATE',
    });

    const scheme = await tx.fieldScheme.findUnique({
      where: { id: input.id },
    });

    if (!scheme) {
      throw new WorkspaceAuthzError('Field scheme not found', 404);
    }

    if (!updatedAtMatches(scheme.updatedAt, input.expectedUpdatedAt)) {
      throw new ConfigurationSaveConflictError();
    }

    const touchAt = new Date();
    await tx.fieldScheme.update({
      where: { id: input.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        updatedAt: touchAt,
      },
    });

    await tx.fieldSchemeField.deleteMany({
      where: { fieldSchemeId: input.id },
    });

    if (fieldsToSave.length > 0) {
      await tx.fieldSchemeField.createMany({
        data: fieldsToSave.map((f) => ({
          fieldSchemeId: input.id,
          fieldId: f.fieldId,
          required: f.required ?? false,
          hidden: f.hidden ?? false,
          orderIndex: f.orderIndex ?? 0,
        })),
      });
    }

    return tx.fieldScheme.findUnique({
      where: { id: input.id },
      include: {
        fields: {
          include: {
            field: true,
          },
          orderBy: { orderIndex: 'asc' },
        },
      },
    });
  });
}

export type FieldSchemeConfigurationDetail = Prisma.PromiseReturnType<
  typeof loadFieldSchemeConfigurationDetail
>;

export async function loadFieldSchemeConfigurationDetail(schemeId: string) {
  return prisma.fieldScheme.findUnique({
    where: { id: schemeId },
    include: {
      fields: {
        include: {
          field: true,
        },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
}