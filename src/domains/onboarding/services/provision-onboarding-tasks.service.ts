import type { GlobalRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  ONBOARDING_CATALOG_VERSION,
  ONBOARDING_JUST_EXPLORING_KEYS,
  ONBOARDING_PARENT_CATALOG_KEY,
  ONBOARDING_TASK_CATALOG,
  ONBOARDING_TASK_CATALOG_ADMIN,
  type OnboardingCatalogRow,
} from '../../../platform/seeding/seeds/onboarding-task-catalog.seed.js';
import { createOnboardingDeskTask } from './create-onboarding-desk-task.service.js';
import { resolveOnboardingDepartmentTags } from './onboarding-department-tags.js';
import { formatOnboardingParentSummary, onboardingParentPlanningWindow } from './onboarding-planning.js';

function activityIsDoneForOnboarding(a: { completedAt: Date | null; currentStatus: { category: string } }): boolean {
  return a.completedAt != null || a.currentStatus.category === 'DONE';
}

function intentMatches(row: OnboardingCatalogRow, profileIntents: string[]): boolean {
  if (row.intents.length === 0) return false;
  return row.intents.some((i) => profileIntents.includes(i));
}

function departmentMatches(row: OnboardingCatalogRow, profileDepartments: string[]): boolean {
  if (row.departments.length === 0) return true;
  if (profileDepartments.length === 0) return false;
  return row.departments.some((d) => profileDepartments.includes(d));
}

function mergeCatalog(globalRole: GlobalRole): OnboardingCatalogRow[] {
  const base = [...ONBOARDING_TASK_CATALOG];
  if (globalRole === 'ADMIN' || globalRole === 'SYSTEM_ADMIN') {
    base.push(...ONBOARDING_TASK_CATALOG_ADMIN);
  }
  return base;
}

function filterCatalogRows(params: {
  rows: OnboardingCatalogRow[];
  profileIntents: string[];
  profileDepartments: string[];
  globalRole: GlobalRole;
}): OnboardingCatalogRow[] {
  const { rows, profileIntents, profileDepartments, globalRole } = params;
  const soleJustExploring =
    profileIntents.length === 1 && profileIntents.includes('JUST_EXPLORING');

  const out: OnboardingCatalogRow[] = [];
  for (const row of rows) {
    if (row.adminCatalogOnly && globalRole !== 'ADMIN' && globalRole !== 'SYSTEM_ADMIN') continue;
    if (row.systemAdminOnly && globalRole !== 'SYSTEM_ADMIN') continue;
    if (row.requiresElevated && !profileIntents.includes('MANAGE_PLATFORM')) continue;
    if (soleJustExploring && !ONBOARDING_JUST_EXPLORING_KEYS.includes(row.key)) continue;
    if (!intentMatches(row, profileIntents)) continue;
    if (!departmentMatches(row, profileDepartments)) continue;
    out.push(row);
  }
  out.sort((a, b) => a.priority - b.priority);
  return out;
}

export type ProvisionItem = {
  title: string;
  activityId?: string;
  onboardingCatalogKey: string;
  onboardingCatalogVersion?: number;
  parentActivityId?: string;
  state: 'created' | 'skipped_open' | 'skipped_done_policy';
};

async function findOpenOnboardingActivity(params: {
  workspaceId: string;
  assigneeId: string;
  onboardingCatalogKey: string;
  parentId?: string | null;
}): Promise<{ id: string; summary: string } | null> {
  const where: {
    workspaceId: string;
    assigneeId: string;
    onboardingCatalogKey: string;
    onboardingSource: string;
    parentId?: string | null;
  } = {
    workspaceId: params.workspaceId,
    assigneeId: params.assigneeId,
    onboardingCatalogKey: params.onboardingCatalogKey,
    onboardingSource: 'onboarding',
  };
  if (params.parentId !== undefined) {
    where.parentId = params.parentId;
  }

  const existing = await prisma.activity.findMany({
    where,
    include: { currentStatus: { select: { category: true } } },
    orderBy: { createdAt: 'desc' },
    take: 8,
  });
  const open = existing.find((r) => !activityIsDoneForOnboarding(r));
  return open ? { id: open.id, summary: open.summary } : null;
}

export async function provisionOnboardingTasks(params: {
  userId: string;
  globalRole: GlobalRole;
  intentKeys: string[];
  departmentKeys: string[];
}): Promise<{
  workspaceId: string;
  parentActivityId: string | null;
  items: ProvisionItem[];
  defaultKanbanBoardId: string | null;
}> {
  const ws = await prisma.workspace.findFirst({
    where: { slug: 'ONBOARDING' },
    select: { id: true, slug: true },
  });
  if (!ws) {
    throw new Error('Onboarding Desk workspace (slug ONBOARDING) not found');
  }

  const viewer = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true, fullName: true },
  });
  if (!viewer) throw new Error('User not found');

  const merged = mergeCatalog(params.globalRole);
  const rows = filterCatalogRows({
    rows: merged,
    profileIntents: params.intentKeys,
    profileDepartments: params.departmentKeys,
    globalRole: params.globalRole,
  });

  const items: ProvisionItem[] = [];
  const version = ONBOARDING_CATALOG_VERSION;
  const { startDate, dueDate } = onboardingParentPlanningWindow();

  let parentId: string | null = null;
  const openParent = await findOpenOnboardingActivity({
    workspaceId: ws.id,
    assigneeId: params.userId,
    onboardingCatalogKey: ONBOARDING_PARENT_CATALOG_KEY,
    parentId: null,
  });

  if (openParent) {
    parentId = openParent.id;
    items.push({
      title: openParent.summary,
      activityId: openParent.id,
      onboardingCatalogKey: ONBOARDING_PARENT_CATALOG_KEY,
      onboardingCatalogVersion: version,
      state: 'skipped_open',
    });
  } else {
    const parentSummary = formatOnboardingParentSummary(viewer);
    const parent = await createOnboardingDeskTask({
      workspaceId: ws.id,
      actorUserId: params.userId,
      assigneeId: params.userId,
      activityTypeKey: 'TASK',
      parentId: null,
      summary: parentSummary,
      description:
        'Your onboarding missions for this session. Complete the sub-tasks below to learn the product.',
      startDate,
      dueDate,
      onboardingCatalogKey: ONBOARDING_PARENT_CATALOG_KEY,
      onboardingCatalogVersion: version,
    });
    parentId = parent.id;
    items.push({
      title: parent.summary,
      activityId: parent.id,
      onboardingCatalogKey: ONBOARDING_PARENT_CATALOG_KEY,
      onboardingCatalogVersion: version,
      state: 'created',
    });
  }

  for (const row of rows) {
    const openChild = await findOpenOnboardingActivity({
      workspaceId: ws.id,
      assigneeId: params.userId,
      onboardingCatalogKey: row.key,
      parentId,
    });
    if (openChild) {
      items.push({
        title: row.title,
        activityId: openChild.id,
        onboardingCatalogKey: row.key,
        onboardingCatalogVersion: version,
        parentActivityId: parentId,
        state: 'skipped_open',
      });
      continue;
    }

    const resolvedDescription = row.description.replace(/\{workspaceId\}/g, ws.id);
    const departmentTags = resolveOnboardingDepartmentTags(row.departments, params.departmentKeys);

    const created = await createOnboardingDeskTask({
      workspaceId: ws.id,
      actorUserId: params.userId,
      assigneeId: params.userId,
      activityTypeKey: 'SUB_TASK',
      parentId,
      summary: row.title,
      description: resolvedDescription,
      tags: departmentTags.length > 0 ? departmentTags : undefined,
      onboardingCatalogKey: row.key,
      onboardingCatalogVersion: version,
    });

    items.push({
      title: row.title,
      activityId: created.id,
      onboardingCatalogKey: row.key,
      onboardingCatalogVersion: version,
      parentActivityId: parentId,
      state: 'created',
    });
  }

  const defaultKanbanBoardName = `${ws.slug} Kanban`;
  const defaultKanban = await prisma.board.findFirst({
    where: {
      workspaceId: ws.id,
      type: 'KANBAN',
      name: defaultKanbanBoardName,
      archived: false,
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });

  return {
    workspaceId: ws.id,
    parentActivityId: parentId,
    items,
    defaultKanbanBoardId: defaultKanban?.id ?? null,
  };
}
