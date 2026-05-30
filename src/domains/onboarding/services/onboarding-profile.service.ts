import type { GlobalRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { ONBOARDING_DEPARTMENT_KEYS } from '../../../platform/seeding/seeds/onboarding-departments.seed.js';
import { ONBOARDING_INTENT_KEYS } from '../../../platform/seeding/seeds/onboarding-intents.seed.js';
import { ONBOARDING_CATALOG_VERSION } from '../../../platform/seeding/seeds/onboarding-task-catalog.seed.js';

const INTENT_SET = new Set<string>(ONBOARDING_INTENT_KEYS as unknown as string[]);
const DEPT_SET = new Set<string>(ONBOARDING_DEPARTMENT_KEYS as unknown as string[]);
const PM_TOOL_SET = new Set(['jira', 'excel', 'others', 'none']);

export type UpsertOnboardingProfileInput = {
  intentKeys?: string[];
  departmentKeys?: string[];
  priorPmTool?: string | null;
};

function validateKeys(keys: string[], allowed: Set<string>, label: string): string | null {
  for (const k of keys) {
    if (!allowed.has(k)) return `Invalid ${label}: ${k}`;
  }
  return null;
}

export async function getOnboardingProfileForUser(userId: string) {
  return prisma.userOnboardingProfile.findUnique({ where: { userId } });
}

export async function updateOnboardingPriorPmTool(userId: string, priorPmTool: string) {
  if (!PM_TOOL_SET.has(priorPmTool)) {
    throw new Error('Invalid priorPmTool');
  }
  return prisma.userOnboardingProfile.upsert({
    where: { userId },
    create: {
      userId,
      intentKeys: [],
      departmentKeys: [],
      priorPmTool,
      catalogVersion: ONBOARDING_CATALOG_VERSION,
    },
    update: {
      priorPmTool,
    },
  });
}

export async function upsertOnboardingProfile(
  userId: string,
  input: UpsertOnboardingProfileInput,
  globalRole: GlobalRole
) {
  const intentKeys = input.intentKeys ?? [];
  const departmentKeys = input.departmentKeys ?? [];

  const intentErr = validateKeys(intentKeys, INTENT_SET, 'intent');
  if (intentErr) throw new Error(intentErr);
  const deptErr = validateKeys(departmentKeys, DEPT_SET, 'department');
  if (deptErr) throw new Error(deptErr);

  if (input.priorPmTool != null && input.priorPmTool !== '' && !PM_TOOL_SET.has(input.priorPmTool)) {
    throw new Error('Invalid priorPmTool');
  }

  if (intentKeys.includes('MANAGE_PLATFORM') && globalRole !== 'ADMIN' && globalRole !== 'SYSTEM_ADMIN') {
    throw new Error('MANAGE_PLATFORM intent is not allowed for this user');
  }

  const priorPmTool =
    input.priorPmTool !== undefined ? input.priorPmTool : undefined;

  return prisma.userOnboardingProfile.upsert({
    where: { userId },
    create: {
      userId,
      intentKeys,
      departmentKeys,
      priorPmTool: priorPmTool ?? null,
      catalogVersion: ONBOARDING_CATALOG_VERSION,
    },
    update: {
      intentKeys,
      departmentKeys,
      catalogVersion: ONBOARDING_CATALOG_VERSION,
      ...(priorPmTool !== undefined ? { priorPmTool } : {}),
    },
  });
}

export async function markOnboardingFirstRunCompleted(userId: string) {
  const existing = await prisma.userOnboardingProfile.findUnique({ where: { userId } });
  if (!existing) {
    throw new Error('Onboarding profile not found');
  }
  await prisma.userOnboardingProfile.update({
    where: { userId },
    data: { completedFirstRunAt: new Date() },
  });
}
