import type { DuePreset } from './query-params.js';

/**
 * Calendar YMD in instance timezone (en-CA → YYYY-MM-DD).
 * Used for due-date presets; Activity.dueDate is stored as UTC midnight for that YMD
 * (see coerceActivityPlanningDateTime in activities-commands.routes.ts).
 */
export function ymdInTimezone(timeZone: string, date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days, 0, 0, 0));
  return next.toISOString().slice(0, 10);
}

/** UTC-midnight instants for calendar-day bounds (matches dueDate storage convention). */
export function utcMidnightForYmd(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

export function buildDuePresetWhere(preset: DuePreset, timeZone: string, refDate = new Date()): Record<string, unknown> {
  const todayYmd = ymdInTimezone(timeZone, refDate);
  const startUtc = utcMidnightForYmd(todayYmd);
  const endUtc = utcMidnightForYmd(addDaysToYmd(todayYmd, 1));

  if (preset === 'today') {
    return {
      dueDate: { gte: startUtc, lt: endUtc },
    };
  }
  return {
    dueDate: { lt: startUtc },
  };
}
