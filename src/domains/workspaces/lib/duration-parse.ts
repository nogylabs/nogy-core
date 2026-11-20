/**
 * Parse Jira-like duration tokens: Xd Yh Zm (any order, optional parts, decimals OK).
 * Days use working-calendar daily minutes (fallback 480).
 * Display uses at most two units (e.g. 1d 4h, 3h 10m).
 */
export class DurationParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DurationParseError';
  }
}

export function parseDurationToMinutes(
  input: string | null | undefined,
  dailyHoursMinutes = 480,
): number | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  // Bare integer → minutes (UI convenience)
  if (/^\d+$/.test(raw)) {
    return Number(raw);
  }

  const re = /(\d+(?:\.\d+)?)\s*([dhm])/gi;
  let match: RegExpExecArray | null;
  let minutes = 0;
  let matched = false;
  const seen = new Set<string>();

  while ((match = re.exec(raw)) !== null) {
    matched = true;
    const n = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (seen.has(unit)) {
      throw new DurationParseError(`Duplicate unit "${unit}" in duration`);
    }
    seen.add(unit);
    if (!Number.isFinite(n) || n < 0) {
      throw new DurationParseError('Duration values must be non-negative');
    }
    if (unit === 'd') minutes += n * dailyHoursMinutes;
    else if (unit === 'h') minutes += n * 60;
    else minutes += n;
  }

  const leftover = raw.replace(/(\d+(?:\.\d+)?)\s*([dhm])/gi, '').replace(/\s+/g, '');
  if (!matched || leftover.length > 0) {
    throw new DurationParseError('Invalid duration. Use formats like 1d 4h 30m or 1.5d');
  }
  return Math.round(minutes);
}

export function formatMinutesToDuration(
  minutes: number | null | undefined,
  dailyHoursMinutes = 480,
  maxParts = 2,
): string {
  if (minutes == null || minutes < 0) return '';
  if (minutes === 0) return '0m';
  const dayLen = dailyHoursMinutes > 0 ? dailyHoursMinutes : 480;
  let rem = Math.round(minutes);
  const d = Math.floor(rem / dayLen);
  rem %= dayLen;
  const h = Math.floor(rem / 60);
  const m = rem % 60;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  const capped = Math.max(1, Math.min(3, maxParts));
  return parts.slice(0, capped).join(' ') || '0m';
}
