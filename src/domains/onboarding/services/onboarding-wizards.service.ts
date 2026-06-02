import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

const REGISTRY_ID_PATTERN = /^(.+)-v(\d+)$/;

export type ParsedWizardRegistryId = {
  registryId: string;
  wizardKey: string;
  wizardVersion: number;
};

export function parseWizardRegistryId(registryId: string): ParsedWizardRegistryId {
  const match = registryId.match(REGISTRY_ID_PATTERN);
  if (!match) {
    throw new Error(`Invalid wizard registry id: ${registryId}`);
  }
  return {
    registryId,
    wizardKey: match[1],
    wizardVersion: Number.parseInt(match[2], 10),
  };
}

export async function getWizardProgressForUser(userId: string, registryId: string) {
  const { wizardKey, wizardVersion } = parseWizardRegistryId(registryId);
  const wizard = await prisma.userOnboardingWizard.findUnique({
    where: {
      userId_wizardKey_wizardVersion: { userId, wizardKey, wizardVersion },
    },
  });
  return { registryId, wizardKey, wizardVersion, wizard };
}

export type UpsertWizardProgressInput = {
  currentStepKey?: string | null;
  status?: string;
  contextJson?: Prisma.InputJsonValue | null;
};

export async function upsertWizardProgress(
  userId: string,
  registryId: string,
  input: UpsertWizardProgressInput
) {
  const { wizardKey, wizardVersion } = parseWizardRegistryId(registryId);
  const now = new Date();
  const status = input.status ?? 'in_progress';

  return prisma.userOnboardingWizard.upsert({
    where: {
      userId_wizardKey_wizardVersion: { userId, wizardKey, wizardVersion },
    },
    create: {
      userId,
      wizardKey,
      wizardVersion,
      status,
      currentStepKey: input.currentStepKey ?? null,
      contextJson: input.contextJson === null ? Prisma.JsonNull : input.contextJson ?? undefined,
      startedAt: now,
      lastSeenAt: now,
    },
    update: {
      status,
      ...(input.currentStepKey !== undefined ? { currentStepKey: input.currentStepKey } : {}),
      ...(input.contextJson !== undefined
        ? { contextJson: input.contextJson === null ? Prisma.JsonNull : input.contextJson }
        : {}),
      lastSeenAt: now,
    },
  });
}

export async function completeWizardProgress(userId: string, registryId: string) {
  const { wizardKey, wizardVersion } = parseWizardRegistryId(registryId);
  const now = new Date();
  return prisma.userOnboardingWizard.upsert({
    where: {
      userId_wizardKey_wizardVersion: { userId, wizardKey, wizardVersion },
    },
    create: {
      userId,
      wizardKey,
      wizardVersion,
      status: 'completed',
      completedAt: now,
      lastSeenAt: now,
      startedAt: now,
    },
    update: {
      status: 'completed',
      completedAt: now,
      lastSeenAt: now,
    },
  });
}

export async function resetWizardProgress(userId: string, registryId: string) {
  const { wizardKey, wizardVersion } = parseWizardRegistryId(registryId);
  const existing = await prisma.userOnboardingWizard.findUnique({
    where: {
      userId_wizardKey_wizardVersion: { userId, wizardKey, wizardVersion },
    },
  });
  if (!existing) {
    return null;
  }
  return prisma.userOnboardingWizard.update({
    where: { id: existing.id },
    data: {
      status: 'not_started',
      currentStepKey: null,
      contextJson: undefined,
      startedAt: null,
      completedAt: null,
      lastSeenAt: new Date(),
    },
  });
}
