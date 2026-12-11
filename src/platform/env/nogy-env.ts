/**
 * Prefer NOGY_* process env keys, with legacy NOGIRA_* fallback (one-release dual-read).
 */
export function envNogy(env: NodeJS.ProcessEnv, suffix: string): string | undefined {
  const primary = env[`NOGY_${suffix}`];
  if (primary !== undefined) return primary;
  return env[`NOGIRA_${suffix}`];
}

/** Same as envNogy but returns empty string when unset. */
export function envNogyOrEmpty(env: NodeJS.ProcessEnv, suffix: string): string {
  return envNogy(env, suffix) ?? '';
}
