import type { EstimationMode, Prisma } from '@prisma/client';
import prisma from '../../../../platform/persistence/prisma.js';

type Tx = Prisma.TransactionClient | typeof prisma;

export class EstimateError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'EstimateError';
    this.statusCode = statusCode;
  }
}

/** Effective estimate: MANUAL uses estimateMinutes (null = unknown); ROLLUP sums eligible children once. */
export async function computeEffectiveEstimateMinutes(
  activityId: string,
  tx: Tx = prisma,
): Promise<number | null> {
  const activity = await tx.activity.findUnique({
    where: { id: activityId },
    select: {
      id: true,
      workspaceId: true,
      estimateMode: true,
      estimateMinutes: true,
      archivedAt: true,
      deletedAt: true,
    },
  });
  if (!activity || activity.archivedAt || activity.deletedAt) return null;
  const mode: EstimationMode = activity.estimateMode ?? 'MANUAL';
  if (mode === 'MANUAL') return activity.estimateMinutes ?? null;

  const children = await tx.activity.findMany({
    where: { parentId: activityId, archivedAt: null, deletedAt: null },
    select: { id: true },
  });
  if (!children.length) return null;

  let sum = 0;
  let any = false;
  for (const child of children) {
    const eff = await computeEffectiveEstimateMinutes(child.id, tx);
    if (eff != null) {
      sum += eff;
      any = true;
    }
  }
  return any ? sum : null;
}

export async function refreshEffectiveEstimate(activityId: string, tx: Tx = prisma): Promise<void> {
  const activity = await tx.activity.findUnique({
    where: { id: activityId },
    select: { id: true, parentId: true, workspaceId: true },
  });
  if (!activity) return;

  const chain: string[] = [];
  let cur: string | null = activityId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    chain.push(cur);
    const parentRow: { parentId: string | null } | null = await tx.activity.findUnique({
      where: { id: cur },
      select: { parentId: true },
    });
    cur = parentRow?.parentId ?? null;
  }

  for (const id of chain) {
    const eff = await computeEffectiveEstimateMinutes(id, tx);
    await tx.activity.update({
      where: { id },
      data: { effectiveEstimateMinutes: eff },
    });
  }
}

export async function patchActivityEstimate(args: {
  activityId: string;
  estimateMode?: EstimationMode;
  estimateMinutes?: number | null;
}) {
  const activity = await prisma.activity.findUnique({ where: { id: args.activityId } });
  if (!activity) throw new EstimateError('Activity not found', 404);

  let nextMode = args.estimateMode ?? activity.estimateMode ?? 'MANUAL';
  let nextMinutes = activity.estimateMinutes;

  if (args.estimateMode === 'ROLLUP' && activity.estimateMode === 'MANUAL') {
    // preserve manual value
    nextMinutes = activity.estimateMinutes;
  }
  if (args.estimateMode === 'MANUAL' && activity.estimateMode === 'ROLLUP') {
    nextMinutes =
      args.estimateMinutes !== undefined
        ? args.estimateMinutes
        : activity.estimateMinutes ?? activity.effectiveEstimateMinutes;
  }
  if (args.estimateMinutes !== undefined && nextMode === 'MANUAL') {
    if (args.estimateMinutes != null && (!Number.isInteger(args.estimateMinutes) || args.estimateMinutes < 0)) {
      throw new EstimateError('estimateMinutes must be a non-negative integer or null');
    }
    nextMinutes = args.estimateMinutes;
  }
  if (nextMode === 'ROLLUP') {
    // minutes stored but not used as boundary while in rollup
  }

  await prisma.$transaction(async (tx) => {
    await tx.activity.update({
      where: { id: args.activityId },
      data: {
        estimateMode: nextMode,
        estimateMinutes: nextMinutes,
      },
    });
    await refreshEffectiveEstimate(args.activityId, tx);
  });

  return prisma.activity.findUnique({
    where: { id: args.activityId },
    select: {
      estimateMode: true,
      estimateMinutes: true,
      effectiveEstimateMinutes: true,
      trackingMode: true,
    },
  });
}

export async function resolveCreateDefaults(args: {
  workspaceId: string;
  activityTypeId: string;
}): Promise<{ estimateMode: EstimationMode; estimateMinutes: number | null; trackingMode: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY' }> {
  const ws = await prisma.workspace.findUnique({
    where: { id: args.workspaceId },
    select: {
      type: true,
      portfolioTemplate: true,
      activityTypeScheme: {
        select: {
          levels: {
            select: {
              level: true,
              assignments: { select: { typeId: true } },
            },
          },
        },
      },
    },
  });

  let level = 0;
  for (const l of ws?.activityTypeScheme?.levels ?? []) {
    if (l.assignments.some((a) => a.typeId === args.activityTypeId)) {
      level = l.level;
      break;
    }
  }

  const custom = await prisma.estimationScheme.findFirst({
    where: { workspaceId: args.workspaceId, isActive: true, isSystemDefault: false },
    include: { levels: true },
  });
  const stored = custom?.levels.find((r) => r.level === level);

  if (stored) {
    return {
      estimateMode: stored.mode,
      estimateMinutes: stored.mode === 'ROLLUP' ? null : stored.effortMinutes,
      trackingMode: stored.trackingMode,
    };
  }

  // Template mirrors estimation-defaults.service
  if (ws?.type === 'PORTFOLIO' || ws?.portfolioTemplate) {
    return { estimateMode: 'ROLLUP', estimateMinutes: null, trackingMode: 'ROLLUP_ONLY' };
  }
  if (level <= 0) return { estimateMode: 'MANUAL', estimateMinutes: null, trackingMode: 'AUTOMATIC' };
  if (level === 1) return { estimateMode: 'MANUAL', estimateMinutes: 480, trackingMode: 'AUTOMATIC' };
  return { estimateMode: 'ROLLUP', estimateMinutes: null, trackingMode: 'ROLLUP_ONLY' };
}
