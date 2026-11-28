import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertCanMutateManual } from '../../workspaces/services/workspace-config-edit-authz.service.js';
import { ConfigurationSaveConflictError } from '../../workspaces/services/workspace-config-edit.errors.js';

export type ScreenFieldLayoutInput = {
  creationDefaultValue?: string | null;
  creationRequiredTo?: string | null;
  creationHideTo?: string | null;
  viewHideTo?: string | null;
  viewEditableBy?: string | null;
};

export type ScreenFieldInput = {
  fieldId: string;
  orderIndex?: number;
  required?: boolean;
  isLocked?: boolean;
};

export type SaveScreenConfigurationInput = {
  id: string;
  name?: string;
  description?: string | null;
  fields: ScreenFieldInput[];
  fieldConfigurations?: Record<string, ScreenFieldLayoutInput>;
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

export async function saveScreenConfiguration(input: SaveScreenConfigurationInput) {
  return prisma.$transaction(async (tx) => {
    await assertCanMutateManual({
      kind: 'SCREEN',
      id: input.id,
      workspaceId: input.workspaceId,
      actor: input.actor,
      operation: 'UPDATE',
    });

    const screen = await tx.screen.findUnique({
      where: { id: input.id },
      include: {
        fields: {
          where: { isLocked: true },
        },
      },
    });

    if (!screen) {
      throw new WorkspaceAuthzError('Screen not found', 404);
    }

    if (!updatedAtMatches(screen.updatedAt, input.expectedUpdatedAt)) {
      throw new ConfigurationSaveConflictError();
    }

    if (screen.screenType === 'STANDARD') {
      const lockedFieldIds = screen.fields.map((f) => f.fieldId);
      const providedFieldIds = input.fields.map((f) => f.fieldId);
      const missingLockedFields = lockedFieldIds.filter((fid) => !providedFieldIds.includes(fid));
      if (missingLockedFields.length > 0) {
        throw new WorkspaceAuthzError(
          'Locked system fields cannot be removed from STANDARD screens',
          400,
        );
      }
    }

    const touchAt = new Date();
    await tx.screen.update({
      where: { id: input.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        updatedAt: touchAt,
      },
    });

    await tx.screenField.deleteMany({
      where: {
        screenId: input.id,
        isLocked: false,
      },
    });

    for (const field of input.fields) {
      const screenField = await tx.screenField.upsert({
        where: {
          screenId_fieldId: {
            screenId: input.id,
            fieldId: field.fieldId,
          },
        },
        update: {
          orderIndex: field.orderIndex ?? 0,
          required: field.required ?? false,
        },
        create: {
          screenId: input.id,
          fieldId: field.fieldId,
          orderIndex: field.orderIndex ?? 0,
          required: field.required ?? false,
          isLocked: field.isLocked ?? false,
        },
      });

      const layout = input.fieldConfigurations?.[field.fieldId];
      if (layout) {
        await tx.screenFieldLayoutSettings.upsert({
          where: { screenFieldId: screenField.id },
          update: {
            creationDefaultValue: layout.creationDefaultValue,
            creationRequiredTo: layout.creationRequiredTo,
            creationHideTo: layout.creationHideTo,
            viewHideTo: layout.viewHideTo,
            viewEditableBy: layout.viewEditableBy,
          },
          create: {
            screenFieldId: screenField.id,
            creationDefaultValue: layout.creationDefaultValue,
            creationRequiredTo: layout.creationRequiredTo ?? 'None',
            creationHideTo: layout.creationHideTo ?? 'None',
            viewHideTo: layout.viewHideTo ?? 'None',
            viewEditableBy: layout.viewEditableBy ?? 'All',
          },
        });
      }
    }

    return tx.screen.findUnique({
      where: { id: input.id },
      include: {
        fields: {
          include: {
            field: true,
            layoutSettings: true,
          },
          orderBy: { orderIndex: 'asc' },
        },
      },
    });
  });
}

export type ScreenConfigurationDetail = Prisma.PromiseReturnType<typeof loadScreenConfigurationDetail>;

export async function loadScreenConfigurationDetail(screenId: string) {
  return prisma.screen.findUnique({
    where: { id: screenId },
    include: {
      fields: {
        include: {
          field: true,
          layoutSettings: true,
        },
        orderBy: { orderIndex: 'asc' },
      },
    },
  });
}