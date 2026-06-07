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

/**
 * NG-713 — intents for wizard-OFF auto-bootstrap.
 * Must NOT be sole `JUST_EXPLORING` (NG-609 Q609.7 limits catalog to 3 missions).
 * Aligns with NG-712 static preview: all six USER catalog missions.
 */
export function wizardOffDefaultIntentKeys(globalRole: GlobalRole): string[] {
  const keys = [...ONBOARDING_INTENT_KEYS] as string[];
  if (globalRole === 'ADMIN' || globalRole === 'SYSTEM_ADMIN') {
    return keys;
  }
  return keys.filter((k) => k !== 'MANAGE_PLATFORM');
}

async function repairWizardOffProfileIntents(
  userId: string,
  globalRole: GlobalRole,
  existing: NonNullable<Awaited<ReturnType<typeof getOnboardingProfileForUser>>>,
) {
  const soleJustExploring =
    existing.intentKeys.length === 1 && existing.intentKeys[0] === 'JUST_EXPLORING';
  if (!soleJustExploring) {
    return existing;
  }
  return upsertOnboardingProfile(
    userId,
    {
      intentKeys: wizardOffDefaultIntentKeys(globalRole),
      departmentKeys: existing.departmentKeys ?? [],
    },
    globalRole,
  );
}

/** NG-713 — self-registered users skip the wizard UI; ensure a profile exists before provision. */
export async function ensureDefaultOnboardingProfile(userId: string, globalRole: GlobalRole) {
  const existing = await getOnboardingProfileForUser(userId);
  if (existing?.intentKeys?.length) {
    return repairWizardOffProfileIntents(userId, globalRole, existing);
  }
  return upsertOnboardingProfile(
    userId,
    {
      intentKeys: wizardOffDefaultIntentKeys(globalRole),
      departmentKeys: [],
    },
    globalRole,
  );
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

/** NG-713 — idempotent; records one-time wizard-OFF auto-redirect. */
export async function markOnboardingFirstRunRedirected(userId: string) {
  const existing = await prisma.userOnboardingProfile.findUnique({ where: { userId } });
  if (!existing) {
    throw new Error('Onboarding profile not found');
  }
  if (existing.onboardingFirstRunRedirectedAt) {
    return existing;
  }
  return prisma.userOnboardingProfile.update({
    where: { userId },
    data: { onboardingFirstRunRedirectedAt: new Date() },
  });
}
