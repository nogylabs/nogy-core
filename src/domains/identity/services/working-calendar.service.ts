import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

const INSTANCE_KEY = 'INSTANCE';
const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
const DEFAULT_DAILY_MINUTES = 480;
const DEFAULT_START = '07:00';
const DEFAULT_END = '19:00';

export type HolidayDto = {
  id: string;
  startDate: string;
  endDate: string | null;
  name: string;
  repeatYearly: boolean;
};

export type WorkingCalendarDto = {
  id: string;
  workingDays: number[];
  dailyHoursMinutes: number;
  workStartTime: string;
  workEndTime: string;
  weeklyHours: number;
  timezone: string;
  holidays: HolidayDto[];
  revisionVersion: number | null;
};

export class WorkingCalendarValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'WorkingCalendarValidationError';
  }
}

function dateToYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseYmd(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new WorkingCalendarValidationError(`Invalid date: ${s}`);
  }
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || dateToYmd(d) !== s) {
    throw new WorkingCalendarValidationError(`Invalid date: ${s}`);
  }
  return d;
}

function parseWorkingDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WORKING_DAYS];
  const days = raw
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return [...new Set(days)].sort((a, b) => a - b);
}

function parseHhMm(s: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) throw new WorkingCalendarValidationError(`Invalid time: ${s}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new WorkingCalendarValidationError(`Invalid time: ${s}`);
  return h * 60 + min;
}

function expandHolidayDays(start: string, end: string | null): string[] {
  const startD = parseYmd(start);
  const endD = parseYmd(end || start);
  if (endD < startD) throw new WorkingCalendarValidationError('endDate must be on or after startDate');
  const out: string[] = [];
  for (let t = startD.getTime(); t <= endD.getTime(); t += 86_400_000) {
    out.push(dateToYmd(new Date(t)));
  }
  return out;
}

function holidaysOverlap(
  aStart: string,
  aEnd: string | null,
  aYearly: boolean,
  bStart: string,
  bEnd: string | null,
  bYearly: boolean,
): boolean {
  const aDays = expandHolidayDays(aStart, aEnd);
  const bDays = expandHolidayDays(bStart, bEnd);
  if (aYearly || bYearly) {
    const aMmDd = new Set(aDays.map((d) => d.slice(5)));
    return bDays.some((d) => aMmDd.has(d.slice(5)));
  }
  const set = new Set(aDays);
  return bDays.some((d) => set.has(d));
}

function toHolidayDto(h: {
  id: string;
  startDate: Date;
  endDate: Date | null;
  name: string;
  repeatYearly: boolean;
}): HolidayDto {
  return {
    id: h.id,
    startDate: dateToYmd(h.startDate),
    endDate: h.endDate ? dateToYmd(h.endDate) : null,
    name: h.name,
    repeatYearly: h.repeatYearly,
  };
}

function configSnapshot(cal: {
  workingDays: unknown;
  dailyHoursMinutes: number;
  workStartTime: string;
  workEndTime: string;
}) {
  return {
    workingDays: parseWorkingDays(cal.workingDays),
    dailyHoursMinutes: cal.dailyHoursMinutes,
    workStartTime: cal.workStartTime,
    workEndTime: cal.workEndTime,
  };
}

async function nextVersion(tx: Prisma.TransactionClient, calendarId: string): Promise<number> {
  const last = await tx.workingCalendarRevision.findFirst({
    where: { workingCalendarId: calendarId },
    orderBy: { versionNumber: 'desc' },
    select: { versionNumber: true },
  });
  return (last?.versionNumber ?? 0) + 1;
}

async function appendRevision(
  tx: Prisma.TransactionClient,
  calendarId: string,
  cal: {
    workingDays: unknown;
    dailyHoursMinutes: number;
    workStartTime: string;
    workEndTime: string;
  },
) {
  const holidays = await tx.workingCalendarHoliday.findMany({
    where: { workingCalendarId: calendarId },
    orderBy: { startDate: 'asc' },
  });
  const versionNumber = await nextVersion(tx, calendarId);
  const effectiveFrom = new Date();
  await tx.workingCalendarRevision.create({
    data: {
      workingCalendarId: calendarId,
      versionNumber,
      effectiveFrom,
      configSnapshot: configSnapshot(cal),
      holidaysSnapshot: holidays.map(toHolidayDto),
    },
  });
  return versionNumber;
}

export function validateCalendarConfig(input: {
  workingDays: number[];
  dailyHoursMinutes: number;
  workStartTime: string;
  workEndTime: string;
}): void {
  if (!input.workingDays.length) {
    throw new WorkingCalendarValidationError('At least one working day is required');
  }
  for (const d of input.workingDays) {
    if (!Number.isInteger(d) || d < 0 || d > 6) {
      throw new WorkingCalendarValidationError('workingDays must be integers 0–6');
    }
  }
  if (
    !Number.isInteger(input.dailyHoursMinutes) ||
    input.dailyHoursMinutes < 1 ||
    input.dailyHoursMinutes > 24 * 60
  ) {
    throw new WorkingCalendarValidationError('dailyHoursMinutes must be between 1 and 1440');
  }
  const start = parseHhMm(input.workStartTime);
  const end = parseHhMm(input.workEndTime);
  if (start >= end) {
    throw new WorkingCalendarValidationError('workStartTime must be before workEndTime');
  }
  if (input.dailyHoursMinutes > end - start) {
    throw new WorkingCalendarValidationError('dailyHoursMinutes cannot exceed the work window length');
  }
}

export async function ensureWorkingCalendar() {
  let cal = await prisma.workingCalendar.findUnique({
    where: { instanceKey: INSTANCE_KEY },
    include: { holidays: { orderBy: { startDate: 'asc' } } },
  });
  if (cal) return cal;

  try {
    cal = await prisma.$transaction(async (tx) => {
      const created = await tx.workingCalendar.create({
        data: {
          instanceKey: INSTANCE_KEY,
          workingDays: DEFAULT_WORKING_DAYS,
          dailyHoursMinutes: DEFAULT_DAILY_MINUTES,
          workStartTime: DEFAULT_START,
          workEndTime: DEFAULT_END,
        },
      });
      await appendRevision(tx, created.id, created);
      return tx.workingCalendar.findUniqueOrThrow({
        where: { id: created.id },
        include: { holidays: { orderBy: { startDate: 'asc' } } },
      });
    });
    return cal;
  } catch (err: unknown) {
    // Concurrent first callers race on unique(instanceKey); winner creates, losers re-read.
    const code = typeof err === 'object' && err && 'code' in err ? (err as { code?: string }).code : undefined;
    if (code !== 'P2002') throw err;
    cal = await prisma.workingCalendar.findUnique({
      where: { instanceKey: INSTANCE_KEY },
      include: { holidays: { orderBy: { startDate: 'asc' } } },
    });
    if (!cal) throw err;
    return cal;
  }
}

export async function getWorkingCalendarView(): Promise<WorkingCalendarDto> {
  const cal = await ensureWorkingCalendar();
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  const lastRev = await prisma.workingCalendarRevision.findFirst({
    where: { workingCalendarId: cal.id },
    orderBy: { versionNumber: 'desc' },
    select: { versionNumber: true },
  });
  const workingDays = parseWorkingDays(cal.workingDays);
  return {
    id: cal.id,
    workingDays,
    dailyHoursMinutes: cal.dailyHoursMinutes,
    workStartTime: cal.workStartTime,
    workEndTime: cal.workEndTime,
    weeklyHours: (workingDays.length * cal.dailyHoursMinutes) / 60,
    timezone: settings?.defaultTimezone ?? 'UTC',
    holidays: cal.holidays.map(toHolidayDto),
    revisionVersion: lastRev?.versionNumber ?? null,
  };
}

export async function putWorkingCalendarConfig(input: {
  workingDays: number[];
  dailyHoursMinutes: number;
  workStartTime: string;
  workEndTime: string;
}): Promise<WorkingCalendarDto> {
  const workingDays = [...new Set(input.workingDays)].sort((a, b) => a - b);
  validateCalendarConfig({ ...input, workingDays });
  const existing = await ensureWorkingCalendar();

  await prisma.$transaction(async (tx) => {
    const updated = await tx.workingCalendar.update({
      where: { id: existing.id },
      data: {
        workingDays,
        dailyHoursMinutes: input.dailyHoursMinutes,
        workStartTime: input.workStartTime,
        workEndTime: input.workEndTime,
      },
    });
    await appendRevision(tx, updated.id, updated);
  });

  return getWorkingCalendarView();
}

export async function createHoliday(input: {
  startDate: string;
  endDate?: string | null;
  name: string;
  repeatYearly?: boolean;
}): Promise<WorkingCalendarDto> {
  const name = String(input.name || '').trim();
  if (!name) throw new WorkingCalendarValidationError('name is required');
  const startDate = input.startDate;
  const endDate = input.endDate && input.endDate !== startDate ? input.endDate : null;
  if (input.repeatYearly && endDate) {
    throw new WorkingCalendarValidationError('Yearly recurrence is only allowed for single-day holidays');
  }
  const days = expandHolidayDays(startDate, endDate);
  // Ranges expand to individual single-day rows: Name (1), Name (2), …
  const entries =
    days.length === 1
      ? [{ day: days[0], name, repeatYearly: Boolean(input.repeatYearly) }]
      : days.map((day, i) => ({ day, name: `${name} (${i + 1})`, repeatYearly: false }));

  const cal = await ensureWorkingCalendar();
  for (const entry of entries) {
    for (const h of cal.holidays) {
      if (
        holidaysOverlap(
          entry.day,
          null,
          entry.repeatYearly,
          dateToYmd(h.startDate),
          h.endDate ? dateToYmd(h.endDate) : null,
          h.repeatYearly,
        )
      ) {
        throw new WorkingCalendarValidationError('This date overlaps an existing non-working day or range');
      }
    }
  }
  // Also prevent overlap within the same range batch
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = entry.repeatYearly ? `Y:${entry.day.slice(5)}` : entry.day;
    if (seen.has(key)) {
      throw new WorkingCalendarValidationError('This date overlaps an existing non-working day or range');
    }
    seen.add(key);
  }

  await prisma.$transaction(async (tx) => {
    for (const entry of entries) {
      await tx.workingCalendarHoliday.create({
        data: {
          workingCalendarId: cal.id,
          startDate: parseYmd(entry.day),
          endDate: null,
          name: entry.name,
          repeatYearly: entry.repeatYearly,
        },
      });
    }
    const updated = await tx.workingCalendar.findUniqueOrThrow({ where: { id: cal.id } });
    await appendRevision(tx, cal.id, updated);
  });

  return getWorkingCalendarView();
}

export async function updateHoliday(
  holidayId: string,
  input: {
    startDate?: string;
    endDate?: string | null;
    name?: string;
    repeatYearly?: boolean;
  },
): Promise<WorkingCalendarDto> {
  const cal = await ensureWorkingCalendar();
  const existing = cal.holidays.find((h) => h.id === holidayId);
  if (!existing) throw new WorkingCalendarValidationError('Holiday not found');

  const startDate = input.startDate ?? dateToYmd(existing.startDate);
  let endDate: string | null =
    input.endDate === undefined
      ? existing.endDate
        ? dateToYmd(existing.endDate)
        : null
      : input.endDate && input.endDate !== startDate
        ? input.endDate
        : null;
  const name = input.name !== undefined ? String(input.name).trim() : existing.name;
  if (!name) throw new WorkingCalendarValidationError('name is required');
  const repeatYearly =
    input.repeatYearly !== undefined ? Boolean(input.repeatYearly) && !endDate : existing.repeatYearly && !endDate;
  if (repeatYearly && endDate) {
    throw new WorkingCalendarValidationError('Yearly recurrence is only allowed for single-day holidays');
  }
  expandHolidayDays(startDate, endDate);

  for (const h of cal.holidays) {
    if (h.id === holidayId) continue;
    if (
      holidaysOverlap(
        startDate,
        endDate,
        repeatYearly,
        dateToYmd(h.startDate),
        h.endDate ? dateToYmd(h.endDate) : null,
        h.repeatYearly,
      )
    ) {
      throw new WorkingCalendarValidationError('This date overlaps an existing non-working day or range');
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.workingCalendarHoliday.update({
      where: { id: holidayId },
      data: {
        startDate: parseYmd(startDate),
        endDate: endDate ? parseYmd(endDate) : null,
        name,
        repeatYearly,
      },
    });
    const updated = await tx.workingCalendar.findUniqueOrThrow({ where: { id: cal.id } });
    await appendRevision(tx, cal.id, updated);
  });

  return getWorkingCalendarView();
}

export async function deleteHoliday(holidayId: string): Promise<WorkingCalendarDto> {
  const cal = await ensureWorkingCalendar();
  const existing = cal.holidays.find((h) => h.id === holidayId);
  if (!existing) throw new WorkingCalendarValidationError('Holiday not found');

  await prisma.$transaction(async (tx) => {
    await tx.workingCalendarHoliday.delete({ where: { id: holidayId } });
    const updated = await tx.workingCalendar.findUniqueOrThrow({ where: { id: cal.id } });
    await appendRevision(tx, cal.id, updated);
  });

  return getWorkingCalendarView();
}

/** Stub for NGDEV-397 consumers */
export function isWorkingDay(ymd: string, workingDays: number[], holidays: HolidayDto[]): boolean {
  const d = parseYmd(ymd);
  const dow = d.getUTCDay();
  if (!workingDays.includes(dow)) return false;
  for (const h of holidays) {
    if (h.repeatYearly) {
      if (ymd.slice(5) === h.startDate.slice(5)) return false;
      continue;
    }
    const days = expandHolidayDays(h.startDate, h.endDate);
    if (days.includes(ymd)) return false;
  }
  return true;
}

export async function getDailyHoursMinutes(): Promise<number> {
  const cal = await ensureWorkingCalendar();
  return cal.dailyHoursMinutes || DEFAULT_DAILY_MINUTES;
}
