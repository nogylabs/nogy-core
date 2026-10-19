import prisma from '../../persistence/prisma.js';

const SOFTWARE_TYPE_SCHEME = 'DEFAULT: Software Type Scheme';
const SOFTWARE_FLOW_SCHEME = 'DEFAULT: Software Flow Scheme';
const SOFTWARE_SCREEN_SCHEME = 'DEFAULT: Software Screen Scheme';
const MOBA_FLOW = 'DEFAULT: MOBA Agent Task Workflow';
const AGENT_TASK_SCREEN = 'DEFAULT: Software Generic Screen';

/** Idempotent patch for warm instances — NG-724-P1. */
export async function ensureMobaAgentTaskReferenceData(): Promise<void> {
  const agentTaskType = await prisma.activityType.findUnique({ where: { key: 'AGENT_TASK' } });
  if (!agentTaskType) {
    console.warn('[moba-seed] AGENT_TASK type missing — run seedActivityTypes first');
    return;
  }

  await ensureAgentTaskInSoftwareTypeScheme(agentTaskType.id);
  await ensureAgentTaskFlowAssignment(agentTaskType.id);
  await ensureAgentTaskScreenAssignment(agentTaskType.id);
}

async function ensureAgentTaskInSoftwareTypeScheme(agentTaskTypeId: string): Promise<void> {
  const scheme = await prisma.activityTypeScheme.findFirst({ where: { name: SOFTWARE_TYPE_SCHEME } });
  if (!scheme) return;

  const level0 = await prisma.activityTypeSchemeLevel.findFirst({
    where: { schemeId: scheme.id, level: 0 },
  });
  if (!level0) return;

  const existing = await prisma.activityTypeSchemeAssignment.findFirst({
    where: { schemeLevelId: level0.id, typeId: agentTaskTypeId },
  });
  if (existing) return;

  const maxOrder = await prisma.activityTypeSchemeAssignment.aggregate({
    where: { schemeLevelId: level0.id },
    _max: { orderIndex: true },
  });

  await prisma.activityTypeSchemeAssignment.create({
    data: {
      schemeLevelId: level0.id,
      typeId: agentTaskTypeId,
      orderIndex: (maxOrder._max.orderIndex ?? -1) + 1,
    },
  });
  console.log('[moba-seed] Added AGENT_TASK to Software type scheme L0');
}

async function ensureAgentTaskFlowAssignment(agentTaskTypeId: string): Promise<void> {
  const flowSchema = await prisma.activityFlowSchema.findFirst({ where: { name: SOFTWARE_FLOW_SCHEME } });
  const flow = await prisma.activityFlow.findFirst({ where: { name: MOBA_FLOW } });
  if (!flowSchema || !flow) return;

  const existing = await prisma.activityFlowAssignment.findFirst({
    where: { flowSchemaId: flowSchema.id, activityTypeId: agentTaskTypeId },
  });
  if (existing) return;

  await prisma.activityFlowAssignment.create({
    data: {
      flowSchemaId: flowSchema.id,
      activityTypeId: agentTaskTypeId,
      flowId: flow.id,
      pinnedVersionNumber: null,
    },
  });
  console.log('[moba-seed] Added AGENT_TASK → MOBA flow assignment');
}

async function ensureAgentTaskScreenAssignment(agentTaskTypeId: string): Promise<void> {
  const screenScheme = await prisma.screenScheme.findFirst({ where: { name: SOFTWARE_SCREEN_SCHEME } });
  const screen = await prisma.screen.findFirst({ where: { name: AGENT_TASK_SCREEN } });
  if (!screenScheme || !screen) return;

  const existing = await prisma.screenAssignment.findUnique({
    where: {
      screenSchemeId_activityTypeId: {
        screenSchemeId: screenScheme.id,
        activityTypeId: agentTaskTypeId,
      },
    },
  });
  if (existing) return;

  await prisma.screenAssignment.create({
    data: {
      screenSchemeId: screenScheme.id,
      activityTypeId: agentTaskTypeId,
      screenId: screen.id,
    },
  });
  console.log('[moba-seed] Added AGENT_TASK screen assignment');
}
