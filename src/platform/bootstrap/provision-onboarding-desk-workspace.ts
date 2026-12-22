import prisma from '../persistence/prisma.js';
import { allocateRoutedIdentity } from '../routing/route-code.js';
import { purgeOrphanGlobalsForWorkspaceKey } from '../../domains/workspaces/services/workspace-cloned-catalog-cleanup.js';
import { cloneActivityTypeScheme } from '../../domains/workspaces/cloning/clone-type-scheme.js';
import { cloneFieldScheme } from '../../domains/workspaces/cloning/clone-field-scheme.js';
import {
  cloneScreens,
  cloneScreenScheme,
} from '../../domains/workspaces/cloning/clone-screen-scheme.js';
import { clonePublishedActivityFlowWithName } from '../../domains/workspaces/cloning/clone-flow-scheme.js';
import {
  applyOnboardingDeskGuestMemberActivityOverrides,
  ensureDefaultMatrixForWorkspace,
} from '../seeding/seeds/workspace-permission-matrix.seed.js';
import { seedOnboardingDeskSpaceKanbanBoard } from '../../domains/boards/shared/board-default-kanban-columns.js';
import { syncOnboardingDeskCatalogParity } from './sync-onboarding-desk-catalog-parity.js';

const WORKSPACE_KEY = 'ONBOARDING';
const WORKSPACE_NAME = 'Onboarding Desk';
const SOURCE_TYPE_SCHEME = 'DEFAULT: Generic Type Scheme';
const SOURCE_FIELD_SCHEME = 'DEFAULT: Minimal Field Scheme';
const SOURCE_SCREEN_SCHEME = 'DEFAULT: Generic Screen Scheme';
const SOURCE_FLOW_NAME = 'DEFAULT: Simplified Universal Workflow';

const TARGET_TYPE_SCHEME = 'ONBOARDING: Type Scheme';
const TARGET_FIELD_SCHEME = 'ONBOARDING: Field Scheme';
const TARGET_SCREEN = 'ONBOARDING: Screen';
const TARGET_SCREEN_SCHEME = 'ONBOARDING: Screen Scheme';
const TARGET_FLOW_NAME = 'ONBOARDING: Activity Flow';
const TARGET_FLOW_SCHEME = 'ONBOARDING: Flow Scheme';

async function resolveOnboardingOwnerUserId(preferred?: string | null): Promise<string | null> {
  if (preferred) return preferred;
  const admin = await prisma.user.findFirst({
    where: { globalRole: 'SYSTEM_ADMIN' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (admin) return admin.id;
  const any = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  return any?.id ?? null;
}

/**
 * NG-099 Phase 1 — idempotent Onboarding Desk workspace (slug `ONBOARDING`) + cloned schemes + matrix overrides + default Kanban.
 */
export async function ensureOnboardingDeskWorkspace(preferredOwnerUserId?: string | null): Promise<void> {
  const existing = await prisma.workspace.findUnique({
    where: { slug: WORKSPACE_KEY },
    select: { id: true, visibility: true },
  });
  if (existing) {
    if (existing.visibility !== 'OPEN') {
      await prisma.workspace.update({
        where: { id: existing.id },
        data: { visibility: 'OPEN' },
      });
      console.log('📝 NG-099: updated Onboarding Desk visibility to OPEN');
    }
    await syncOnboardingDeskCatalogParity();
    return;
  }

  const ownerUserId = await resolveOnboardingOwnerUserId(preferredOwnerUserId);
  if (!ownerUserId) {
    console.warn('NG-099: skip Onboarding Desk — no user to assign as owner');
    return;
  }

  console.log('🌱 NG-099: provisioning Onboarding Desk workspace…');

  await prisma.$transaction(async (tx) => {
    await purgeOrphanGlobalsForWorkspaceKey(tx, WORKSPACE_KEY);
  });

  const activityTypeSchemeId = await cloneActivityTypeScheme(prisma, SOURCE_TYPE_SCHEME, WORKSPACE_KEY);
  await prisma.activityTypeScheme.update({
    where: { id: activityTypeSchemeId },
    data: { name: TARGET_TYPE_SCHEME },
  });

  const fieldSchemeId = await cloneFieldScheme(prisma, SOURCE_FIELD_SCHEME, WORKSPACE_KEY);
  await prisma.fieldScheme.update({
    where: { id: fieldSchemeId },
    data: { name: TARGET_FIELD_SCHEME },
  });

  const screenMap = await cloneScreens(prisma, SOURCE_SCREEN_SCHEME, WORKSPACE_KEY);
  for (const newScreenId of screenMap.values()) {
    await prisma.screen.update({
      where: { id: newScreenId },
      data: { name: TARGET_SCREEN },
    });
  }

  const screenSchemeId = await cloneScreenScheme(prisma,
    SOURCE_SCREEN_SCHEME,
    WORKSPACE_KEY,
    activityTypeSchemeId,
    fieldSchemeId,
    screenMap
  );
  await prisma.screenScheme.update({
    where: { id: screenSchemeId },
    data: { name: TARGET_SCREEN_SCHEME },
  });

  const onboardingFlowId = await clonePublishedActivityFlowWithName(prisma, SOURCE_FLOW_NAME, TARGET_FLOW_NAME);

  const flowSchema = await prisma.activityFlowSchema.create({
    data: {
      name: TARGET_FLOW_SCHEME,
      description: 'Onboarding Desk — Task and Sub-task use the simplified universal workflow (NG-099).',
      activityTypeSchemeId,
      isDefault: false,
    },
  });

  const taskType = await prisma.activityType.findUnique({ where: { key: 'TASK' } });
  const subTaskType = await prisma.activityType.findUnique({ where: { key: 'SUB_TASK' } });
  for (const t of [taskType, subTaskType]) {
    if (!t) continue;
    await prisma.activityFlowAssignment.create({
      data: {
        flowSchemaId: flowSchema.id,
        activityTypeId: t.id,
        flowId: onboardingFlowId,
        pinnedVersionNumber: null,
      },
    });
  }

  const routedWorkspace = await allocateRoutedIdentity(prisma.workspace);
  const workspace = await prisma.workspace.create({
    data: {
      id: routedWorkspace.id,
      routeCode: routedWorkspace.routeCode,
      name: WORKSPACE_NAME,
      slug: WORKSPACE_KEY,
      type: 'CUSTOM',
      path: '/onboarding',
      description: 'Instance onboarding workspace (NG-099).',
      ownerUserId,
      visibility: 'OPEN',
      activityTypeSchemeId,
      activityFlowSchemaId: flowSchema.id,
      screenSchemeId,
    },
  });

  // NG-734-B1 / NGB-069 — P9 counter required for activity key minting
  const { createWorkspaceActivityCounter } = await import(
    '../../domains/activities/services/activity-key-allocation.service.js'
  );
  await createWorkspaceActivityCounter(prisma as any, workspace.id);

  await prisma.workspaceMembership.upsert({
    where: {
      workspaceId_userId: { workspaceId: workspace.id, userId: ownerUserId },
    },
    create: {
      workspaceId: workspace.id,
      userId: ownerUserId,
      role: 'MANAGER',
    },
    update: { role: 'MANAGER' },
  });

  await ensureDefaultMatrixForWorkspace(workspace.id);
  await applyOnboardingDeskGuestMemberActivityOverrides(workspace.id);

  try {
    await seedOnboardingDeskSpaceKanbanBoard(workspace.id, workspace.slug, ownerUserId);
  } catch (e) {
    console.error('⚠️  NG-099: default Kanban seed failed:', e);
  }

  console.log(`✅ NG-099: Onboarding Desk ready (${workspace.id})`);
  await syncOnboardingDeskCatalogParity();
}
