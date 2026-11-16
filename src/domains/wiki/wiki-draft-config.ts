/** NG-774 — draft autosave / lease timing from ENV (Q774.8). */

function readPositiveInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    console.warn(`[wiki-draft-config] invalid ${name}=${raw}; using ${fallback}`);
    return fallback;
  }
  return n;
}

export type WikiDraftTimingConfig = {
  localIdleMs: number;
  serverIdleMs: number;
  maxUnsavedMs: number;
  heartbeatMs: number;
  leaseTtlMs: number;
  inactiveReleaseMs: number;
};

export function getWikiDraftTimingConfig(): WikiDraftTimingConfig {
  const localIdleMs = readPositiveInt('WIKI_DRAFT_LOCAL_IDLE_MS', 500, 50, 10_000);
  const serverIdleMs = readPositiveInt('WIKI_DRAFT_AUTOSAVE_IDLE_MS', 30_000, 1_000, 600_000);
  let maxUnsavedMs = readPositiveInt('WIKI_DRAFT_MAX_UNSAVED_MS', 60_000, 1_000, 600_000);
  const heartbeatMs = readPositiveInt('WIKI_EDIT_HEARTBEAT_MS', 30_000, 5_000, 300_000);
  let leaseTtlMs = readPositiveInt('WIKI_EDIT_LEASE_TTL_MS', 120_000, 10_000, 3_600_000);
  const inactiveReleaseMs = readPositiveInt('WIKI_EDIT_INACTIVE_RELEASE_MS', 300_000, 30_000, 3_600_000);

  if (maxUnsavedMs < serverIdleMs) {
    console.warn('[wiki-draft-config] MAX_UNSAVED < AUTOSAVE_IDLE; clamping MAX_UNSAVED');
    maxUnsavedMs = serverIdleMs;
  }
  if (leaseTtlMs <= heartbeatMs) {
    console.warn('[wiki-draft-config] LEASE_TTL <= HEARTBEAT; clamping LEASE_TTL');
    leaseTtlMs = heartbeatMs * 2;
  }

  return { localIdleMs, serverIdleMs, maxUnsavedMs, heartbeatMs, leaseTtlMs, inactiveReleaseMs };
}

/** Non-sensitive timings safe to expose to the browser. */
export function getWikiDraftClientConfig() {
  return getWikiDraftTimingConfig();
}

export function isWikiDraftLifecycleEnabled(): boolean {
  const raw = (process.env.WIKI_DRAFT_LIFECYCLE_ENABLED ?? 'true').toLowerCase();
  return raw !== '0' && raw !== 'false' && raw !== 'off';
}
