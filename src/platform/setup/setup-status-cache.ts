/**
 * NG-510 — steady-state health snapshot after initialization (no repeated DB probes).
 */
import type { SetupLifecycleState } from './setup-lifecycle.js';

type SteadyHealthSnapshot = {
  setupState: SetupLifecycleState;
  loginEnabled: boolean;
};

let steadyHealth: SteadyHealthSnapshot | null = null;

export function getSteadyHealthSnapshot(): SteadyHealthSnapshot | null {
  return steadyHealth;
}

export function setSteadyHealthSnapshot(setupState: SetupLifecycleState, loginEnabled: boolean): void {
  if (loginEnabled && setupState === 'INITIALIZED') {
    steadyHealth = { setupState, loginEnabled: true };
  }
}

export function invalidateSetupStatusCache(): void {
  steadyHealth = null;
}
