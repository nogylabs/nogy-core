/**
 * NG-510 — Docker/orchestration liveness without full setup-status / InstanceSettings row.
 */
import prisma from '../persistence/prisma.js';
import type { SetupLifecycleState } from './setup-lifecycle.js';
import { getSteadyHealthSnapshot, setSteadyHealthSnapshot } from './setup-status-cache.js';
import { getSetupStatusLite } from './setup-status-lite.js';
import { appVersion } from '../app-version.js';

export type HealthPayload = {
  status: 'ok';
  setupState: SetupLifecycleState;
  loginEnabled: boolean;
  version: string;
  instanceInitialized?: boolean;
  errorCode?: string | null;
};

export async function getHealthPayload(): Promise<HealthPayload> {
  const snap = getSteadyHealthSnapshot();
  if (snap?.loginEnabled) {
    return {
      status: 'ok',
      setupState: snap.setupState,
      loginEnabled: true,
      version: appVersion(),
      instanceInitialized: true,
      errorCode: null,
    };
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    try {
      const lite = await getSetupStatusLite();
      return {
        status: 'ok',
        setupState: 'DB_INVALID',
        loginEnabled: false,
        version: appVersion(),
        instanceInitialized: lite.instanceInitialized === true,
        errorCode: lite.errorCode ?? null,
      };
    } catch {
      const { isInstanceInitializedMarkerPresent } = await import('./instance-initialized-marker.js');
      const { SETUP_UNAVAILABLE_ERROR_CODE } = await import('./setup-lifecycle.js');
      const initialized = isInstanceInitializedMarkerPresent();
      return {
        status: 'ok',
        setupState: 'DB_INVALID',
        loginEnabled: false,
        version: appVersion(),
        instanceInitialized: initialized,
        errorCode: initialized ? SETUP_UNAVAILABLE_ERROR_CODE : null,
      };
    }
  }

  const lite = await getSetupStatusLite();
  if (lite.loginEnabled) {
    setSteadyHealthSnapshot(lite.state, lite.loginEnabled);
  }
  return {
    status: 'ok',
    setupState: lite.state,
    loginEnabled: lite.loginEnabled,
    version: appVersion(),
    instanceInitialized: lite.instanceInitialized === true,
    errorCode: lite.errorCode ?? null,
  };
}
