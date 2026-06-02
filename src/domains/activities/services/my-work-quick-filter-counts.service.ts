import prisma from '../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { buildActivitySearchWhere } from '../../search/shared/build-where.js';
import type { ActivityStatusCategory } from '@prisma/client';
import type { DuePreset } from '../../search/shared/query-params.js';

export type QuickFilterCounts = {
  dueToday: number;
  overdue: number;
  blocked: number;
  waitingOnMe: number;
};

async function loadInstanceTimezone(): Promise<string> {
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  return row?.defaultTimezone || 'UTC';
}

async function countForPreset(args: {
  userId: string;
  effectiveWorkspaceIds: string[];
  instanceTimezone: string;
  assigneeIds?: string[];
  statusCategories?: ActivityStatusCategory[];
  duePreset?: DuePreset;
}): Promise<number> {
  if (args.effectiveWorkspaceIds.length === 0) return 0;

  const where = buildActivitySearchWhere({
    effectiveWorkspaceIds: args.effectiveWorkspaceIds,
    q: '',
    assigneeIds: args.assigneeIds || [],
    reporterIds: [],
    typeKeys: [],
    statusKeys: [],
    statusCategories: args.statusCategories,
    duePreset: args.duePreset ?? null,
    instanceTimezone: args.instanceTimezone,
  });

  return prisma.activity.count({ where });
}

export async function getMyWorkQuickFilterCounts(userId: string, globalRole?: string): Promise<QuickFilterCounts> {
  const [discoverable, instanceTimezone] = await Promise.all([
    listDiscoverableWorkspaceIds(userId, globalRole),
    loadInstanceTimezone(),
  ]);

  const [dueToday, overdue, blocked, waitingOnMe] = await Promise.all([
    countForPreset({
      userId,
      effectiveWorkspaceIds: discoverable,
      instanceTimezone,
      assigneeIds: [userId],
      duePreset: 'today',
    }),
    countForPreset({
      userId,
      effectiveWorkspaceIds: discoverable,
      instanceTimezone,
      assigneeIds: [userId],
      duePreset: 'overdue',
    }),
    countForPreset({
      userId,
      effectiveWorkspaceIds: discoverable,
      instanceTimezone,
      assigneeIds: [userId],
      statusCategories: ['BLOCKED'],
    }),
    countForPreset({
      userId,
      effectiveWorkspaceIds: discoverable,
      instanceTimezone,
      assigneeIds: [userId],
      statusCategories: ['WAITING'],
    }),
  ]);

  return { dueToday, overdue, blocked, waitingOnMe };
}
