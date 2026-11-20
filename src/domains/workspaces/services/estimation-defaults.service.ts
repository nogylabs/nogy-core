import type { EstimationMode, PortfolioTemplate, WorkspaceType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getDailyHoursMinutes } from '../../identity/services/working-calendar.service.js';
import {
  DurationParseError,
  formatMinutesToDuration,
  parseDurationToMinutes,
} from '../lib/duration-parse.js';

export type EstimationRowDto = {
  level: number;
  activityTypes: string[];
  mode: 'MANUAL' | 'ROLLUP';
  effortMinutes: number | null;
  effortLabel: string;
  trackingMode: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY';
};

export type EstimationDefaultsView = {
  success: true;
  mode: 'DEFAULTS' | 'CUSTOM';
  schemeId: string | null;
  dailyHoursMinutes: number;
  rows: EstimationRowDto[];
};

export class EstimationDefaultsError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'EstimationDefaultsError';
    this.statusCode = statusCode;
  }
}

type SchemeLevel = {
  level: number;
  activityTypes: string[];
};

async function loadSchemeLevels(workspaceId: string): Promise<{
  type: WorkspaceType;
  portfolioTemplate: PortfolioTemplate | null;
  levels: SchemeLevel[];
}> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      type: true,
      portfolioTemplate: true,
      activityTypeSchemeId: true,
      activityTypeScheme: {
        select: {
          levels: {
            orderBy: { level: 'desc' },
            select: {
              level: true,
              assignments: {
                orderBy: { orderIndex: 'asc' },
                select: { type: { select: { name: true } } },
              },
            },
          },
        },
      },
    },
  });
  if (!ws) throw new EstimationDefaultsError('Workspace not found', 404);

  const levels: SchemeLevel[] = (ws.activityTypeScheme?.levels ?? []).map((l) => ({
    level: l.level,
    activityTypes: l.assignments.map((a) => a.type.name),
  }));

  return {
    type: ws.type,
    portfolioTemplate: ws.portfolioTemplate,
    levels,
  };
}

function templateModeForLevel(
  workspaceType: WorkspaceType,
  portfolioTemplate: PortfolioTemplate | null,
  level: number,
): {
  mode: EstimationMode;
  effortMinutes: number | null;
  trackingMode: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY';
} {
  // Portfolio (+ SAFe / Waterfall): all Rollup
  if (workspaceType === 'PORTFOLIO' || portfolioTemplate) {
    return { mode: 'ROLLUP', effortMinutes: null, trackingMode: 'ROLLUP_ONLY' };
  }
  // DEVELOPMENT (and others): L0 Manual unset, L1 Manual 8h, L2+ Rollup
  if (level <= 0) return { mode: 'MANUAL', effortMinutes: null, trackingMode: 'AUTOMATIC' };
  if (level === 1) return { mode: 'MANUAL', effortMinutes: 480, trackingMode: 'AUTOMATIC' };
  return { mode: 'ROLLUP', effortMinutes: null, trackingMode: 'ROLLUP_ONLY' };
}

function buildTemplateRows(
  levels: SchemeLevel[],
  workspaceType: WorkspaceType,
  portfolioTemplate: PortfolioTemplate | null,
  dailyHoursMinutes: number,
): EstimationRowDto[] {
  return levels.map((l) => {
    const t = templateModeForLevel(workspaceType, portfolioTemplate, l.level);
    return {
      level: l.level,
      activityTypes: l.activityTypes,
      mode: t.mode,
      effortMinutes: t.effortMinutes,
      trackingMode: t.trackingMode,
      effortLabel:
        t.mode === 'ROLLUP'
          ? 'Calculated'
          : formatMinutesToDuration(t.effortMinutes, dailyHoursMinutes),
    };
  });
}

async function getCustomScheme(workspaceId: string) {
  return prisma.estimationScheme.findFirst({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    include: { levels: { orderBy: { level: 'desc' } } },
  });
}

export async function getWorkspaceEstimationDefaultsView(
  workspaceId: string,
): Promise<EstimationDefaultsView> {
  const dailyHoursMinutes = await getDailyHoursMinutes();
  const meta = await loadSchemeLevels(workspaceId);
  const custom = await getCustomScheme(workspaceId);

  if (!custom) {
    return {
      success: true,
      mode: 'DEFAULTS',
      schemeId: null,
      dailyHoursMinutes,
      rows: buildTemplateRows(meta.levels, meta.type, meta.portfolioTemplate, dailyHoursMinutes),
    };
  }

  const byLevel = new Map(custom.levels.map((r) => [r.level, r]));
  const rows: EstimationRowDto[] = meta.levels.map((l) => {
    const stored = byLevel.get(l.level);
    const template = templateModeForLevel(meta.type, meta.portfolioTemplate, l.level);
    const mode = (stored?.mode ?? template.mode) as 'MANUAL' | 'ROLLUP';
    const effortMinutes = mode === 'ROLLUP' ? null : (stored?.effortMinutes ?? null);
    const trackingMode = (stored?.trackingMode ?? template.trackingMode) as
      | 'AUTOMATIC'
      | 'MANUAL_ONLY'
      | 'ROLLUP_ONLY';
    return {
      level: l.level,
      activityTypes: l.activityTypes,
      mode,
      effortMinutes,
      trackingMode,
      effortLabel: mode === 'ROLLUP' ? 'Calculated' : formatMinutesToDuration(effortMinutes, dailyHoursMinutes),
    };
  });

  return {
    success: true,
    mode: 'CUSTOM',
    schemeId: custom.id,
    dailyHoursMinutes,
    rows,
  };
}

export async function customizeWorkspaceEstimationDefaults(
  workspaceId: string,
): Promise<EstimationDefaultsView> {
  const existing = await getCustomScheme(workspaceId);
  if (existing) return getWorkspaceEstimationDefaultsView(workspaceId);

  const dailyHoursMinutes = await getDailyHoursMinutes();
  const meta = await loadSchemeLevels(workspaceId);
  const template = buildTemplateRows(meta.levels, meta.type, meta.portfolioTemplate, dailyHoursMinutes);

  await prisma.estimationScheme.create({
    data: {
      workspaceId,
      name: 'Workspace estimation defaults',
      isSystemDefault: false,
      isActive: true,
      levels: {
        create: template.map((r) => ({
          level: r.level,
          mode: r.mode,
          effortMinutes: r.mode === 'ROLLUP' ? null : r.effortMinutes,
          trackingMode: r.trackingMode,
        })),
      },
    },
  });

  return getWorkspaceEstimationDefaultsView(workspaceId);
}

export async function resetWorkspaceEstimationDefaults(
  workspaceId: string,
): Promise<EstimationDefaultsView> {
  await prisma.estimationScheme.updateMany({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    data: { isActive: false },
  });
  return getWorkspaceEstimationDefaultsView(workspaceId);
}

export type EstimationPutRow = {
  level: number;
  mode: 'MANUAL' | 'ROLLUP';
  effortMinutes?: number | null;
  effort?: string | null;
  trackingMode?: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY';
};

export async function putWorkspaceEstimationDefaults(
  workspaceId: string,
  rows: EstimationPutRow[],
): Promise<EstimationDefaultsView> {
  const view = await getWorkspaceEstimationDefaultsView(workspaceId);
  if (view.mode !== 'CUSTOM' || !view.schemeId) {
    throw new EstimationDefaultsError(
      'Workspace uses system defaults. Use POST …/customize before saving.',
      409,
    );
  }
  if (!Array.isArray(rows)) {
    throw new EstimationDefaultsError('Body must include rows: array');
  }

  const dailyHoursMinutes = view.dailyHoursMinutes;
  const meta = await loadSchemeLevels(workspaceId);
  const allowedLevels = new Set(meta.levels.map((l) => l.level));

  const normalized: Array<{
    level: number;
    mode: EstimationMode;
    effortMinutes: number | null;
    trackingMode: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY';
  }> = [];
  for (const row of rows) {
    if (!allowedLevels.has(row.level)) {
      throw new EstimationDefaultsError(`Unknown level ${row.level}`);
    }
    if (row.mode !== 'MANUAL' && row.mode !== 'ROLLUP') {
      throw new EstimationDefaultsError('mode must be MANUAL or ROLLUP');
    }
    const trackingMode = row.trackingMode ?? templateModeForLevel(meta.type, meta.portfolioTemplate, row.level).trackingMode;
    if (!['AUTOMATIC', 'MANUAL_ONLY', 'ROLLUP_ONLY'].includes(trackingMode)) {
      throw new EstimationDefaultsError('trackingMode must be AUTOMATIC, MANUAL_ONLY, or ROLLUP_ONLY');
    }
    let effortMinutes: number | null = null;
    if (row.mode === 'MANUAL') {
      if (row.effort != null && String(row.effort).trim() !== '') {
        try {
          effortMinutes = parseDurationToMinutes(String(row.effort), dailyHoursMinutes);
        } catch (e) {
          if (e instanceof DurationParseError) throw new EstimationDefaultsError(e.message);
          throw e;
        }
      } else if (row.effortMinutes != null) {
        if (!Number.isInteger(row.effortMinutes) || row.effortMinutes < 0) {
          throw new EstimationDefaultsError('effortMinutes must be a non-negative integer');
        }
        effortMinutes = row.effortMinutes;
      }
    }
    normalized.push({ level: row.level, mode: row.mode, effortMinutes, trackingMode });
  }

  const schemeId = view.schemeId;
  await prisma.$transaction(async (tx) => {
    await tx.estimationLevelDefault.deleteMany({ where: { schemeId } });
    if (normalized.length) {
      await tx.estimationLevelDefault.createMany({
        data: normalized.map((r) => ({
          schemeId,
          level: r.level,
          mode: r.mode,
          effortMinutes: r.effortMinutes,
          trackingMode: r.trackingMode,
        })),
      });
    }
  });

  return getWorkspaceEstimationDefaultsView(workspaceId);
}
