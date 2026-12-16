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
import { seedStarterCatalogue } from '../seeding/seeds/starter-catalogue.seed.js';
import {
  SETUP_BOOTSTRAP_PHASE_LABELS,
  SETUP_BOOTSTRAP_PHASE_ORDER,
  type SetupBootstrapPhase,
  type SetupOperation,
} from './setup-lifecycle.js';

export type SetupAdminInput = {
  email: string;
  password: string;
  fullName: string;
};

let currentBootstrapPhase: SetupBootstrapPhase | null = null;
const completedPhases = new Set<SetupBootstrapPhase>();
let bootstrapRunning = false;
let bootstrapFailedMessage: string | null = null;
let bootstrapPromise: Promise<void> | null = null;

export function getCurrentBootstrapPhase(): SetupBootstrapPhase | null {
  return currentBootstrapPhase;
}

export function isBootstrapRunning(): boolean {
  return bootstrapRunning;
}

export function getBootstrapFailedMessage(): string | null {
  return bootstrapFailedMessage;
}

export function getBootstrapOperations(): SetupOperation[] {
  return SETUP_BOOTSTRAP_PHASE_ORDER.map((id) => {
    let status: SetupOperation['status'] = 'pending';
    if (completedPhases.has(id)) {
      status = 'done';
    } else if (currentBootstrapPhase === id) {
      status = bootstrapFailedMessage ? 'failed' : 'running';
    } else if (bootstrapFailedMessage && currentBootstrapPhase && SETUP_BOOTSTRAP_PHASE_ORDER.indexOf(id) > SETUP_BOOTSTRAP_PHASE_ORDER.indexOf(currentBootstrapPhase)) {
      status = 'pending';
    }
    return {
      id,
      label: SETUP_BOOTSTRAP_PHASE_LABELS[id],
      status,
    };
  });
}

function markPhaseDone(phase: SetupBootstrapPhase): void {
  completedPhases.add(phase);
}

function resetBootstrapLedger(): void {
  completedPhases.clear();
  currentBootstrapPhase = null;
  bootstrapFailedMessage = null;
}

export async function runReferenceSeeds(): Promise<void> {
  currentBootstrapPhase = 'creating_default_values';
  await seedActivityTypes();
  await seedActivityStatuses();
  await seedSystemFields();
  await seedCustomFields();
  await seedPriorityScheme();
  markPhaseDone('creating_default_values');

  currentBootstrapPhase = 'creating_templates';
  await seedFieldSchemes();
  await seedActivityFlows();
  await seedActivityTypeSchemes();
  markPhaseDone('creating_templates');

  currentBootstrapPhase = 'creating_schemes';
  await seedActivityFlowSchemas();
  await seedScreens();
  await seedScreenSchemes();
  await ensureMobaAgentTaskReferenceData();
  markPhaseDone('creating_schemes');
}

export async function bootstrapWarmInstance(client: PrismaClient = prisma): Promise<void> {
  // Upgrade-safe activity-type catalog sync (idempotent upserts; no scheme auto-enable)
  await seedActivityTypes();
  // NG-775 — warm-seed DEFAULT Ops/BizDev/Marketing fields, schemes, screens, flows
  await seedActivityStatuses();
  await seedCustomFields();
  await seedFieldSchemes();
  await seedActivityFlows();
  await seedActivityTypeSchemes();
  await seedScreens();
  await seedScreenSchemes();
  await seedActivityFlowSchemas();
  await seedPermissionsCatalog();
  await ensureDefaultMatricesForAllWorkspaces();
  await ensureOnboardingDeskWorkspace();
  const { repairMissingWorkspaceActivityCounters } = await import(
    '../../domains/activities/services/activity-key-allocation.service.js'
  );
  await repairMissingWorkspaceActivityCounters(client);
  await seedDefaultSavedFilters();
}

export async function bootstrapColdInstance(
  admin: SetupAdminInput,
  client: PrismaClient = prisma,
): Promise<void> {
  resetBootstrapLedger();
  bootstrapRunning = true;
  currentBootstrapPhase = 'building_system';

  try {
    await seedPermissionsCatalog();

    const existing = await client.instanceSettings.findUnique({ where: { id: 'INSTANCE' } });
    if (existing?.setupCompleted) {
      await bootstrapWarmInstance(client);
      markPhaseDone('building_system');
      currentBootstrapPhase = null;
      bootstrapRunning = false;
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

    markPhaseDone('building_system');

    await runReferenceSeeds();

    currentBootstrapPhase = 'seeding_starter_catalogue';
    await seedStarterCatalogue(client, { createdByUserId: adminUserId });
    markPhaseDone('seeding_starter_catalogue');

    currentBootstrapPhase = 'creating_onboarding_tasks';
    await ensureOnboardingDeskWorkspace(adminUserId);
    const { repairMissingWorkspaceActivityCounters } = await import(
      '../../domains/activities/services/activity-key-allocation.service.js'
    );
    await repairMissingWorkspaceActivityCounters(client);
    await ensureDefaultMatricesForAllWorkspaces();
    await seedDefaultSavedFilters();
    markPhaseDone('creating_onboarding_tasks');

    currentBootstrapPhase = 'final_validation';
    await client.instanceSettings.update({
      where: { id: 'INSTANCE' },
      data: {
        setupCompleted: true,
        setupCompletedAt: new Date(),
      },
    });
    markPhaseDone('final_validation');

    const { invalidateSetupStatusCache, setSteadyHealthSnapshot } = await import(
      './setup-status-cache.js'
    );
    invalidateSetupStatusCache();
    setSteadyHealthSnapshot('INITIALIZED', true);

    const { invalidateInstallBootstrapToken } = await import('./install-bootstrap-token-store.js');
    invalidateInstallBootstrapToken();
    const { clearAllSetupSessions } = await import('./setup-session.js');
    clearAllSetupSessions();
    const { markInstanceInitializedOnDisk } = await import('./instance-initialized-marker.js');
    markInstanceInitializedOnDisk();

    currentBootstrapPhase = null;
    bootstrapRunning = false;
  } catch (e) {
    bootstrapFailedMessage = e instanceof Error ? e.message : 'Installation failed';
    bootstrapRunning = false;
    throw e;
  }
}

/**
 * Start cold bootstrap once in the background. Returns whether a new run started.
 * Idempotent while a run is already in progress.
 */
export function startBootstrapColdInstanceAsync(
  admin: SetupAdminInput,
  client: PrismaClient = prisma,
  onDone?: () => void,
): { started: boolean; alreadyRunning: boolean } {
  if (bootstrapRunning || bootstrapPromise) {
    return { started: false, alreadyRunning: true };
  }
  bootstrapPromise = bootstrapColdInstance(admin, client)
    .catch((e) => {
      console.error('[setup] Cold bootstrap failed:', e);
    })
    .finally(() => {
      bootstrapPromise = null;
      onDone?.();
    });
  return { started: true, alreadyRunning: false };
}

export async function markSetupIncompleteRecovery(client: PrismaClient = prisma): Promise<void> {
  const row = await client.instanceSettings.findUnique({ where: { id: 'INSTANCE' } });
  if (row && !row.setupCompleted) {
    return;
  }
}
