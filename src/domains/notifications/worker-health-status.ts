export type WorkerHealthStatus = 'online' | 'degraded' | 'offline' | 'unknown';

export type HeartbeatRow = {
  instanceId: string;
  modes: string;
  lastHeartbeatAt: Date;
  lastQueueError: string | null;
};

const KNOWN_MODES = new Set(['email', 'notification']);

export function classifyMode(
  mode: string,
  rows: HeartbeatRow[],
  required: Set<string>,
  now: number,
  staleMs: number,
): WorkerHealthStatus {
  if (!KNOWN_MODES.has(mode)) return 'unknown';
  const instances = rows.filter((row) => row.modes.split(',').map((part) => part.trim()).includes(mode));
  const fresh = instances.filter((row) => now - row.lastHeartbeatAt.getTime() <= staleMs);
  if (fresh.some((row) => row.lastQueueError)) return 'degraded';
  if (fresh.length > 0) return 'online';
  if (!required.has(mode)) return 'unknown';
  return 'offline';
}
