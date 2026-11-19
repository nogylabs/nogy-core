import prisma from '../../../../platform/persistence/prisma.js';
import {
  getWorkingCalendarView,
  isWorkingDay,
} from '../../../identity/services/working-calendar.service.js';

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function ymdInTz(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function parseHm(hm: string): number {
  const [h, m] = hm.split(':').map((x) => Number(x));
  return (h || 0) * 60 + (m || 0);
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Local wall minutes since midnight for an instant in a timezone. */
function localMinutesOfDay(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return hh * 60 + mm;
}

/**
 * Minutes of [rangeStart, rangeEnd) that fall on local dayYmd inside [workStart, workEnd).
 * Uses endpoints + full-day coverage heuristic (accurate for contiguous sessions).
 */
function minutesOnDay(args: {
  dayYmd: string;
  rangeStart: Date;
  rangeEnd: Date;
  timeZone: string;
  workStartHm: string;
  workEndHm: string;
}): number {
  const workStart = parseHm(args.workStartHm);
  const workEnd = parseHm(args.workEndHm);
  const windowLen = workEnd - workStart;
  if (windowLen <= 0) return 0;

  const startYmd = ymdInTz(args.rangeStart, args.timeZone);
  const endYmd = ymdInTz(args.rangeEnd, args.timeZone);

  if (args.dayYmd < startYmd || args.dayYmd > endYmd) return 0;

  let from = workStart;
  let to = workEnd;

  if (args.dayYmd === startYmd) {
    from = Math.max(from, localMinutesOfDay(args.rangeStart, args.timeZone));
  }
  if (args.dayYmd === endYmd) {
    to = Math.min(to, localMinutesOfDay(args.rangeEnd, args.timeZone));
  }

  // Full middle days
  if (args.dayYmd > startYmd && args.dayYmd < endYmd) {
    return windowLen;
  }

  return Math.max(0, Math.min(windowLen, to - from));
}

export type DaySuggestion = { workDate: string; minutes: number };

/** Compute pending automatic suggestions from unreviewed session intervals. */
export async function computePendingSuggestions(activityId: string): Promise<{
  suggestions: DaySuggestion[];
  pendingMinutes: number;
  openSessionId: string | null;
  longRunning: boolean;
}> {
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  const timeZone = settings?.defaultTimezone || 'UTC';
  const cal = await getWorkingCalendarView();
  const workingDays = Array.isArray(cal.workingDays) ? cal.workingDays : [1, 2, 3, 4, 5];
  const holidays = cal.holidays || [];

  const sessions = await prisma.workSession.findMany({
    where: { activityId },
    orderBy: { startedAt: 'asc' },
  });

  const now = new Date();
  const byDay = new Map<string, number>();
  let openSessionId: string | null = null;
  let earliestUnreviewed: Date | null = null;

  for (const s of sessions) {
    const rangeStart =
      s.reviewedThrough && s.reviewedThrough > s.startedAt ? s.reviewedThrough : s.startedAt;
    const rangeEnd = s.endedAt ?? now;
    if (!s.endedAt) openSessionId = s.id;
    if (rangeEnd <= rangeStart) continue;
    if (!earliestUnreviewed || rangeStart < earliestUnreviewed) earliestUnreviewed = rangeStart;

    let day = ymdInTz(rangeStart, timeZone);
    const lastDay = ymdInTz(rangeEnd, timeZone);
    for (let i = 0; i < 90; i++) {
      if (isWorkingDay(day, workingDays, holidays)) {
        const mins = minutesOnDay({
          dayYmd: day,
          rangeStart,
          rangeEnd,
          timeZone,
          workStartHm: cal.workStartTime,
          workEndHm: cal.workEndTime,
        });
        if (mins > 0) byDay.set(day, (byDay.get(day) || 0) + mins);
      }
      if (day === lastDay) break;
      day = addDaysYmd(day, 1);
    }
  }

  const suggestions = [...byDay.entries()]
    .map(([workDate, minutes]) => ({
      workDate,
      minutes: Math.min(1440, Math.max(0, Math.round(minutes))),
    }))
    .filter((s) => s.minutes > 0)
    .sort((a, b) => a.workDate.localeCompare(b.workDate));

  const pendingMinutes = suggestions.reduce((sum, s) => sum + s.minutes, 0);

  let longRunning = false;
  if (earliestUnreviewed) {
    let cursor = ymdInTz(earliestUnreviewed, timeZone);
    const today = ymdInTz(now, timeZone);
    let workingCount = 0;
    for (let i = 0; i < 40; i++) {
      if (isWorkingDay(cursor, workingDays, holidays)) workingCount += 1;
      if (cursor === today) break;
      cursor = addDaysYmd(cursor, 1);
    }
    longRunning = workingCount >= 10;
  }

  return { suggestions, pendingMinutes, openSessionId, longRunning };
}
