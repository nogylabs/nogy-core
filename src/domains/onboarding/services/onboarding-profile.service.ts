import type { GlobalRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { ONBOARDING_DEPARTMENT_KEYS } from '../../../platform/seeding/seeds/onboarding-departments.seed.js';
import { ONBOARDING_INTENT_KEYS } from '../../../platform/seeding/seeds/onboarding-intents.seed.js';
import { ONBOARDING_CATALOG_VERSION } from '../../../platform/seeding/seeds/onboarding-task-catalog.seed.js';

const INTENT_SET = new Set<string>(ONBOARDING_INTENT_KEYS as unknown as string[]);
const DEPT_SET = new Set<string>(ONBOARDING_DEPARTMENT_KEYS as unknown as string[]);

export type UpsertOnboardingProfileInput = {
  intentKeys: string[];
  departmentKeys: string[];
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

export async function upsertOnboardingProfile(
  userId: string,
  input: UpsertOnboardingProfileInput,
  globalRole: GlobalRole
) {
  const intentErr = validateKeys(input.intentKeys, INTENT_SET, 'intent');
  if (intentErr) throw new Error(intentErr);
  const deptErr = validateKeys(input.departmentKeys, DEPT_SET, 'department');
  if (deptErr) throw new Error(deptErr);

  if (input.intentKeys.includes('MANAGE_PLATFORM') && globalRole !== 'ADMIN' && globalRole !== 'SYSTEM_ADMIN') {
    throw new Error('MANAGE_PLATFORM intent is not allowed for this user');
  }

  return prisma.userOnboardingProfile.upsert({
    where: { userId },
    create: {
      userId,
      intentKeys: input.intentKeys,
      departmentKeys: input.departmentKeys,
      catalogVersion: ONBOARDING_CATALOG_VERSION,
    },
    update: {
      intentKeys: input.intentKeys,
      departmentKeys: input.departmentKeys,
      catalogVersion: ONBOARDING_CATALOG_VERSION,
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
