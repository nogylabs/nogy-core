import bcrypt from 'bcrypt';
import type { PrismaClient } from '@prisma/client';
import prisma from '../persistence/prisma.js';
import { seedActivityTypes } from '../seeding/seeds/activity-types.seed.js';
import { seedActivityStatuses } from '../seeding/seeds/activity-statuses.seed.js';
import { seedSystemFields } from '../seeding/seeds/system-fields.seed.js';
import { seedCustomFields } from '../seeding/seeds/custom-fields.seed.js';
import { seedPriorityScheme } from '../seeding/seeds/priority-scheme.seed.js';
import { seedFieldSchemes } from '../seeding/seeds/field-schemes.seed.js';
import { seedActivityFlows } from '../seeding/seeds/activity-flows.seed.js';
import { seedActivityTypeSchemes } from '../seeding/seeds/activity-type-schemes.seed.js';
import { seedActivityFlowSchemas } from '../seeding/seeds/activity-flow-schemas.seed.js';
import { seedScreens } from '../seeding/seeds/screens.seed.js';
import { seedScreenSchemes } from '../seeding/seeds/screen-schemes.seed.js';
import { ensureMobaAgentTaskReferenceData } from '../seeding/seeds/moba-agent-task.seed.js';
import { seedPermissionsCatalog } from '../seeding/seeds/permissions-catalog.seed.js';
import { ensureDefaultMatricesForAllWorkspaces } from '../seeding/seeds/workspace-permission-matrix.seed.js';
import { ensureOnboardingDeskWorkspace } from '../bootstrap/provision-onboarding-desk-workspace.js';
import { seedDefaultSavedFilters } from '../../domains/filters/seeds/default-saved-filters.seed.js';
import type { SetupBootstrapPhase } from './setup-lifecycle.js';

export type SetupAdminInput = {
  email: string;
  password: string;
  fullName: string;
};

let currentBootstrapPhase: SetupBootstrapPhase | null = null;

export function getCurrentBootstrapPhase(): SetupBootstrapPhase | null {
  return currentBootstrapPhase;
}

export async function runReferenceSeeds(): Promise<void> {
  currentBootstrapPhase = 'creating_default_values';
  await seedActivityTypes();
  await seedActivityStatuses();
  await seedSystemFields();
  await seedCustomFields();
  await seedPriorityScheme();
  currentBootstrapPhase = 'creating_templates';
  await seedFieldSchemes();
  await seedActivityFlows();
  await seedActivityTypeSchemes();
  currentBootstrapPhase = 'creating_schemes';
  await seedActivityFlowSchemas();
  await seedScreens();
  await seedScreenSchemes();
  await ensureMobaAgentTaskReferenceData();
}

export async function bootstrapWarmInstance(client: PrismaClient = prisma): Promise<void> {
  await seedPermissionsCatalog();
  await ensureDefaultMatricesForAllWorkspaces();
  await ensureOnboardingDeskWorkspace();
  await seedDefaultSavedFilters();
}

export async function bootstrapColdInstance(
  admin: SetupAdminInput,
  client: PrismaClient = prisma,
): Promise<void> {
  currentBootstrapPhase = 'building_system';

  await seedPermissionsCatalog();

  const existing = await client.instanceSettings.findUnique({ where: { id: 'INSTANCE' } });
  if (existing?.setupCompleted) {
    await bootstrapWarmInstance(client);
    return;
  }

  if (!existing) {
    await client.instanceSettings.create({
      data: {
        id: 'INSTANCE',
        auditRetentionDays: null,
        passwordTokenTTLHours: 48,
        smtpEnabled: false,
        setupCompleted: false,
      },
    });
  }

  let localDir = await client.directory.findFirst({
    where: { type: 'INTERNAL', isDefault: true },
  });
  if (!localDir) {
    localDir = await client.directory.create({
      data: {
        name: 'Local',
        type: 'INTERNAL',
        isDefault: true,
        isActive: true,
      },
    });
  }

  const email = admin.email.trim().toLowerCase();
  const hashedPassword = await bcrypt.hash(admin.password, 10);

  const existingAdmin = await client.user.findFirst({ where: { email } });
  let adminUserId: string;
  if (existingAdmin) {
    adminUserId = existingAdmin.id;
    await client.user.update({
      where: { id: existingAdmin.id },
      data: {
        password: hashedPassword,
        fullName: admin.fullName.trim(),
        emailVerified: true,
        globalRole: 'SYSTEM_ADMIN',
        isAccountEnabled: true,
        origin: 'SYSTEM',
        lifecycleStatus: 'ACTIVE',
      },
    });
  } else {
    const adminUser = await client.user.create({
      data: {
        email,
        password: hashedPassword,
        fullName: admin.fullName.trim(),
        emailVerified: true,
        globalRole: 'SYSTEM_ADMIN',
        isAccountEnabled: true,
        origin: 'SYSTEM',
        lifecycleStatus: 'ACTIVE',
      },
    });
    adminUserId = adminUser.id;
  }

  const linked = await client.userDirectoryAccount.findFirst({
    where: { userId: adminUserId, directoryId: localDir.id },
  });
  if (!linked) {
    await client.userDirectoryAccount.create({
      data: {
        userId: adminUserId,
        directoryId: localDir.id,
        username: email,
        isActive: true,
      },
    });
  }

  await runReferenceSeeds();

  currentBootstrapPhase = 'creating_onboarding_tasks';
  await ensureOnboardingDeskWorkspace(adminUserId);
  await ensureDefaultMatricesForAllWorkspaces();
  await seedDefaultSavedFilters();

  await client.instanceSettings.update({
    where: { id: 'INSTANCE' },
    data: {
      setupCompleted: true,
      setupCompletedAt: new Date(),
    },
  });

  const { invalidateSetupStatusCache, setSteadyHealthSnapshot } = await import(
    './setup-status-cache.js'
  );
  invalidateSetupStatusCache();
  setSteadyHealthSnapshot('INITIALIZED', true);

  currentBootstrapPhase = null;
}

export async function markSetupIncompleteRecovery(client: PrismaClient = prisma): Promise<void> {
  const row = await client.instanceSettings.findUnique({ where: { id: 'INSTANCE' } });
  if (row && !row.setupCompleted) {
    return;
  }
}
