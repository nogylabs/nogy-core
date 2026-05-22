import { Prisma } from '@prisma/client';
import prisma from '../persistence/prisma.js';
import { getEffectiveDatabaseUrl } from './application-config.js';
import { getCurrentBootstrapPhase } from './bootstrap-runner.js';
import type { SetupLifecycleState, SetupStatusPayload } from './setup-lifecycle.js';
import { testDatabaseConnection } from './prisma-for-url.js';
import { isDatabaseSchemaMigrated } from './schema-ready.js';
import { invalidateSetupStatusCache, setSteadyHealthSnapshot } from './setup-status-cache.js';

let lastDbError: string | null = null;
let recoveryMode = false;

export function setRecoveryMode(enabled: boolean, message?: string): void {
  recoveryMode = enabled;
  if (message) lastDbError = message;
  if (!enabled) lastDbError = null;
  invalidateSetupStatusCache();
}

export function clearRecoveryMode(): void {
  setRecoveryMode(false);
}

/** NG-510 — shared resolver; never selects full InstanceSettings row (no logoData). */
export async function resolveSetupStatus(): Promise<SetupStatusPayload> {
  if (recoveryMode) {
    return {
      state: 'RECOVERY_MODE',
      setupCompleted: false,
      databaseConfigured: Boolean(getEffectiveDatabaseUrl()),
      bootstrapPhase: getCurrentBootstrapPhase(),
      message: lastDbError || 'Setup requires operator attention',
      loginEnabled: false,
    };
  }

  const databaseUrl = getEffectiveDatabaseUrl();
  if (!databaseUrl) {
    return {
      state: 'DB_REQUIRED',
      setupCompleted: false,
      databaseConfigured: false,
      bootstrapPhase: null,
      message: 'Database connection is not configured',
      loginEnabled: false,
    };
  }

  try {
    await testDatabaseConnection(databaseUrl);
    lastDbError = null;
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : 'Database connection failed';
    return {
      state: 'DB_INVALID',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: null,
      message: lastDbError,
      loginEnabled: false,
    };
  }

  const schemaReady = await isDatabaseSchemaMigrated(databaseUrl);
  if (!schemaReady) {
    return {
      state: 'BOOTSTRAPPING',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: 'building_system',
      message: 'Database schema is not ready; run migrations',
      loginEnabled: false,
    };
  }

  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { setupCompleted: true },
    });
    if (settings?.setupCompleted) {
      const payload: SetupStatusPayload = {
        state: 'INITIALIZED',
        setupCompleted: true,
        databaseConfigured: true,
        bootstrapPhase: null,
        message: null,
        loginEnabled: true,
      };
      setSteadyHealthSnapshot(payload.state, payload.loginEnabled);
      return payload;
    }

    const phase = getCurrentBootstrapPhase();
    if (phase) {
      return {
        state: 'BOOTSTRAPPING',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: phase,
        message: null,
        loginEnabled: false,
      };
    }

    if (settings && !settings.setupCompleted) {
      return {
        state: 'ADMIN_REQUIRED',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: null,
        message: 'Create the first system administrator account',
        loginEnabled: false,
      };
    }

    return {
      state: 'ADMIN_REQUIRED',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: null,
      message: 'Complete setup by creating the first administrator',
      loginEnabled: false,
    };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021') {
      return {
        state: 'BOOTSTRAPPING',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: 'building_system',
        message: 'Database schema is not ready; run migrations',
        loginEnabled: false,
      };
    }
    lastDbError = e instanceof Error ? e.message : 'Unknown error';
    setRecoveryMode(true, lastDbError);
    return {
      state: 'RECOVERY_MODE',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: null,
      message: lastDbError,
      loginEnabled: false,
    };
  }
}

/** Setup wizard — same lite resolver as gate (NG-510). */
export async function getSetupStatus(): Promise<SetupStatusPayload> {
  return resolveSetupStatus();
}

export async function assertLoginAllowed(): Promise<SetupStatusPayload> {
  const status = await resolveSetupStatus();
  if (!status.loginEnabled) {
    return status;
  }
  return status;
}
