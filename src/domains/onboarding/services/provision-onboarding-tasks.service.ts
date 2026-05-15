import type { GlobalRole } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  ONBOARDING_CATALOG_VERSION,
  ONBOARDING_TASK_CATALOG,
  ONBOARDING_TASK_CATALOG_ADMIN,
  type OnboardingCatalogRow,
} from '../../../platform/seeding/seeds/onboarding-task-catalog.seed.js';
import { createOnboardingDeskTask } from './create-onboarding-desk-task.service.js';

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
    if (!intentMatches(row, profileIntents)) continue;
    if (!departmentMatches(row, profileDepartments)) continue;
    if (soleJustExploring && row.deepLink) {
      const dl = row.deepLink;
      if (dl.includes('/plan') || dl.includes('/insights')) continue;
    }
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
  state: 'created' | 'skipped_open' | 'skipped_done_policy';
};

export async function provisionOnboardingTasks(params: {
  userId: string;
  globalRole: GlobalRole;
  intentKeys: string[];
  departmentKeys: string[];
}): Promise<{ workspaceId: string; items: ProvisionItem[]; defaultKanbanBoardId: string | null }> {
  const ws = await prisma.workspace.findFirst({
    where: { slug: 'ONBOARDING' },
    select: { id: true, slug: true },
  });
  if (!ws) {
    throw new Error('Onboarding Desk workspace (slug ONBOARDING) not found');
  }

  const merged = mergeCatalog(params.globalRole);
  const rows = filterCatalogRows({
    rows: merged,
    profileIntents: params.intentKeys,
    profileDepartments: params.departmentKeys,
    globalRole: params.globalRole,
  });

  const items: ProvisionItem[] = [];
  const version = ONBOARDING_CATALOG_VERSION;

  for (const row of rows) {
    const existing = await prisma.activity.findMany({
      where: {
        workspaceId: ws.id,
        assigneeId: params.userId,
        onboardingCatalogKey: row.key,
        onboardingSource: 'onboarding',
      },
      include: { currentStatus: { select: { category: true } } },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
    const open = existing.find((r) => !activityIsDoneForOnboarding(r));
    if (open) {
      items.push({
        title: row.title,
        activityId: open.id,
        onboardingCatalogKey: row.key,
        onboardingCatalogVersion: version,
        state: 'skipped_open',
      });
      continue;
    }

    const created = await createOnboardingDeskTask({
      workspaceId: ws.id,
      actorUserId: params.userId,
      assigneeId: params.userId,
      summary: row.title,
      description: row.description,
      onboardingCatalogKey: row.key,
      onboardingCatalogVersion: version,
    });

    items.push({
      title: row.title,
      activityId: created.id,
      onboardingCatalogKey: row.key,
      onboardingCatalogVersion: version,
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

  return { workspaceId: ws.id, items, defaultKanbanBoardId: defaultKanban?.id ?? null };
}
