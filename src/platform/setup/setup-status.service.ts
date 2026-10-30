import { Prisma } from '@prisma/client';
import prisma from '../persistence/prisma.js';
import { getEffectiveDatabaseUrl } from './application-config.js';
import {
  getBootstrapFailedMessage,
  getBootstrapOperations,
  getCurrentBootstrapPhase,
  isBootstrapRunning,
} from './bootstrap-runner.js';
import {
  SETUP_UNAVAILABLE_ERROR_CODE,
  type SetupStatusPayload,
} from './setup-lifecycle.js';
import { testDatabaseConnection } from './prisma-for-url.js';
import { isDatabaseSchemaMigrated } from './schema-ready.js';
import { invalidateSetupStatusCache, setSteadyHealthSnapshot } from './setup-status-cache.js';
import { isInstanceInitializedMarkerPresent } from './instance-initialized-marker.js';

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

function withProgressFlags(payload: SetupStatusPayload): SetupStatusPayload {
  const setupInProgress = isBootstrapRunning() || payload.state === 'BOOTSTRAPPING';
  const instanceInitialized =
    payload.instanceInitialized === true ||
    payload.setupCompleted === true ||
    (payload.loginEnabled === true && payload.state === 'INITIALIZED');
  return {
    ...payload,
    setupInProgress,
    instanceInitialized,
    errorCode: payload.errorCode ?? null,
  };
}

function databaseUnavailablePayload(message: string): SetupStatusPayload {
  const initialized = isInstanceInitializedMarkerPresent();
  return withProgressFlags({
    state: 'DB_INVALID',
    setupCompleted: initialized,
    databaseConfigured: Boolean(getEffectiveDatabaseUrl()),
    bootstrapPhase: null,
    message: initialized
      ? 'The application cannot reach PostgreSQL. NoGira Core is running, but the database is unavailable.'
      : message,
    loginEnabled: false,
    instanceInitialized: initialized,
    errorCode: initialized ? SETUP_UNAVAILABLE_ERROR_CODE : null,
    setupInProgress: false,
  });
}

/** NG-510 — shared resolver; never selects full InstanceSettings row (no logoData). */
export async function resolveSetupStatus(): Promise<SetupStatusPayload> {
  if (recoveryMode) {
    return withProgressFlags({
      state: 'RECOVERY_MODE',
      setupCompleted: false,
      databaseConfigured: Boolean(getEffectiveDatabaseUrl()),
      bootstrapPhase: getCurrentBootstrapPhase(),
      message: lastDbError || getBootstrapFailedMessage() || 'Setup requires operator attention',
      loginEnabled: false,
    });
  }

  const databaseUrl = getEffectiveDatabaseUrl();
  if (!databaseUrl) {
    if (isInstanceInitializedMarkerPresent()) {
      return databaseUnavailablePayload('Database connection is not configured');
    }
    return withProgressFlags({
      state: 'DB_REQUIRED',
      setupCompleted: false,
      databaseConfigured: false,
      bootstrapPhase: null,
      message: 'Database connection is not configured',
      loginEnabled: false,
    });
  }

  try {
    await testDatabaseConnection(databaseUrl);
    lastDbError = null;
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : 'Database connection failed';
    return databaseUnavailablePayload(lastDbError);
  }

  const schemaReady = await isDatabaseSchemaMigrated(databaseUrl);
  if (!schemaReady) {
    return withProgressFlags({
      state: 'BOOTSTRAPPING',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: 'building_system',
      message: 'Database schema is not ready; run migrations',
      loginEnabled: false,
    });
  }

  try {
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { setupCompleted: true },
    });
    if (settings?.setupCompleted) {
      const { markInstanceInitializedOnDisk } = await import('./instance-initialized-marker.js');
      markInstanceInitializedOnDisk();
      const payload: SetupStatusPayload = {
        state: 'INITIALIZED',
        setupCompleted: true,
        databaseConfigured: true,
        bootstrapPhase: null,
        message: null,
        loginEnabled: true,
        setupInProgress: false,
        instanceInitialized: true,
        errorCode: null,
      };
      setSteadyHealthSnapshot(payload.state, payload.loginEnabled);
      return payload;
    }

    const failMsg = getBootstrapFailedMessage();
    if (failMsg && !isBootstrapRunning()) {
      return withProgressFlags({
        state: 'RECOVERY_MODE',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: getCurrentBootstrapPhase(),
        message: failMsg,
        loginEnabled: false,
      });
    }

    const phase = getCurrentBootstrapPhase();
    if (phase || isBootstrapRunning()) {
      return withProgressFlags({
        state: 'BOOTSTRAPPING',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: phase,
        message: null,
        loginEnabled: false,
      });
    }

    if (settings && !settings.setupCompleted) {
      return withProgressFlags({
        state: 'ADMIN_REQUIRED',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: null,
        message: 'Create the first system administrator account',
        loginEnabled: false,
      });
    }

    return withProgressFlags({
      state: 'ADMIN_REQUIRED',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: null,
      message: 'Complete setup by creating the first administrator',
      loginEnabled: false,
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021') {
      return withProgressFlags({
        state: 'BOOTSTRAPPING',
        setupCompleted: false,
        databaseConfigured: true,
        bootstrapPhase: 'building_system',
        message: 'Database schema is not ready; run migrations',
        loginEnabled: false,
      });
    }
    lastDbError = e instanceof Error ? e.message : 'Unknown error';
    setRecoveryMode(true, lastDbError);
    return withProgressFlags({
      state: 'RECOVERY_MODE',
      setupCompleted: false,
      databaseConfigured: true,
      bootstrapPhase: null,
      message: lastDbError,
      loginEnabled: false,
    });
  }
}

/** Attach authorised operation rows when the caller has a valid setup session. */
export function attachAuthorisedOperations(payload: SetupStatusPayload): SetupStatusPayload {
  if (!payload.setupInProgress && payload.state !== 'BOOTSTRAPPING' && payload.state !== 'RECOVERY_MODE') {
    if (payload.state === 'INITIALIZED') {
      return {
        ...payload,
        operations: getBootstrapOperations().map((op) => ({ ...op, status: 'done' as const })),
      };
    }
    return payload;
  }
  return { ...payload, operations: getBootstrapOperations() };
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
