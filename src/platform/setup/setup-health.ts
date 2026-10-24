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
};

export async function getHealthPayload(): Promise<HealthPayload> {
  const snap = getSteadyHealthSnapshot();
  if (snap?.loginEnabled) {
    return {
      status: 'ok',
      setupState: snap.setupState,
      loginEnabled: true,
      version: appVersion(),
    };
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return { status: 'ok', setupState: 'DB_INVALID', loginEnabled: false, version: appVersion() };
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
  };
}
