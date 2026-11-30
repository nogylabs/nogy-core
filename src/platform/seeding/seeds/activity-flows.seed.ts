import prisma from '../../persistence/prisma.js';

type FlowDefinition = {
  name: string;
  description: string;
  nodes: Array<{
    statusKey: string | null; // null for Start node
    posX: number;
    posY: number;
    label?: string;
    /** NG-098 Phase 1: when true, status is reachable without an explicit incoming edge. Start must stay false. */
    isGlobalEntry?: boolean;
  }>;
  transitions: Array<{
    fromStatusKey: string | null;
    toStatusKey: string;
    label?: string;
    fromPort?: string;
    toPort?: string;
  }>;
};

/**
 * NG-724-P10: simplified per-action Agent Task flow. Shape from dogfood
 * `TEST: Agent Simplified Workflow` published v2 (`07e19f0a-eeae-4562-9393-383a9105208c`).
 * Every Agent Task (create-plan / implement / release) shares one lifecycle;
 * behavior selection is by task description keyword, not by status (see NG-724-P10).
 * Supersedes the multi-status TEST v4 layout from NG-724-P5-D.
 */
export const MOBA_AGENT_TASK_WORKFLOW_NAME = 'DEFAULT: MOBA Agent Task Workflow';

export const MOBA_AGENT_TASK_WORKFLOW: FlowDefinition = {
  name: MOBA_AGENT_TASK_WORKFLOW_NAME,
  description: 'MOBA simplified per-action Agent Task flow (NGF-080 / NG-724-P10)',
  nodes: [
    { statusKey: null, posX: -120, posY: -75 },
    { statusKey: 'TODO', posX: 60, posY: 60, isGlobalEntry: true },
    { statusKey: 'IN_PROGRESS', posX: 45, posY: 225, isGlobalEntry: true },
    { statusKey: 'BLOCKED', posX: 390, posY: 225, isGlobalEntry: true },
    { statusKey: 'READY_FOR_REVIEW', posX: 60, posY: 390, isGlobalEntry: true },
    { statusKey: 'DONE', posX: 60, posY: 555, isGlobalEntry: true },
    { statusKey: 'CANCELLED', posX: 405, posY: 555, isGlobalEntry: true },
  ],
  transitions: [
    { fromStatusKey: null, toStatusKey: 'TODO', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
    { fromStatusKey: 'TODO', toStatusKey: 'IN_PROGRESS', label: 'start', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
    { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
    { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'READY_FOR_REVIEW', label: 'to review', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
    { fromStatusKey: 'BLOCKED', toStatusKey: 'TODO', fromPort: 'TOP_CENTER', toPort: 'RIGHT_BOTTOM' },
    { fromStatusKey: 'READY_FOR_REVIEW', toStatusKey: 'DONE', label: 'done', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
  ],
};

const defaultFlows: FlowDefinition[] = [
  {
    name: 'DEFAULT: Software Delivery Workflow',
    description: 'Minimal, flexible flow supporting both Kanban and Scrum',
    // Graph captured from local Postgres: `DEV: Software Delivery Workflow` latest PUBLISHED (v2) → canonical DEFAULT seed name (2026-05-14).
    nodes: [
      { statusKey: null, posX: 150, posY: 60 },
      { statusKey: 'TODO', posX: 315, posY: 210, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 300, posY: 390, isGlobalEntry: true },
      { statusKey: 'BLOCKED', posX: 645, posY: 390, isGlobalEntry: true },
      { statusKey: 'IN_REVIEW', posX: 270, posY: 555, isGlobalEntry: true },
      { statusKey: 'REOPENED', posX: -90, posY: 555, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 315, posY: 720, isGlobalEntry: true },
      { statusKey: 'CANCELLED', posX: 585, posY: 720, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'TODO', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'TODO', toStatusKey: 'IN_PROGRESS', label: 'Start work', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_TOP', toPort: 'LEFT_TOP' },
      { fromStatusKey: 'BLOCKED', toStatusKey: 'IN_PROGRESS', fromPort: 'LEFT_BOTTOM', toPort: 'RIGHT_BOTTOM' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'IN_REVIEW', label: 'Submit for review', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'DONE', label: 'Approve', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'IN_PROGRESS', label: 'Request changes', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
      { fromStatusKey: 'REOPENED', toStatusKey: 'IN_PROGRESS', label: 'Resume work', fromPort: 'TOP_RIGHT', toPort: 'LEFT_TOP' },
      { fromStatusKey: 'DONE', toStatusKey: 'REOPENED', label: 'Reopen', fromPort: 'LEFT_CENTER', toPort: 'BOTTOM_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'TODO', label: 'Return to backlog', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
    ],
  },
  {
    name: 'DEFAULT: Service Desk Workflow',
    description: 'Customer support and incident management workflow',
    nodes: [
      { statusKey: null, posX: 105, posY: 75 }, // Start
      { statusKey: 'OPEN', posX: 300, posY: 200 },
      { statusKey: 'IN_PROGRESS', posX: 330, posY: 435 },
      { statusKey: 'WAITING_FOR_CUSTOMER', posX: 720, posY: 435 },
      { statusKey: 'CANCELLED', posX: -45, posY: 435 },
      { statusKey: 'RESOLVED', posX: 420, posY: 645 },
      { statusKey: 'CLOSED', posX: 795, posY: 645 },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'OPEN', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'IN_PROGRESS', label: 'Start work', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'WAITING_FOR_CUSTOMER', label: 'Wait for customer', fromPort: 'RIGHT_BOTTOM', toPort: 'LEFT_BOTTOM' },
      { fromStatusKey: 'WAITING_FOR_CUSTOMER', toStatusKey: 'IN_PROGRESS', label: 'Customer responded', fromPort: 'LEFT_TOP', toPort: 'RIGHT_TOP' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'RESOLVED', label: 'Resolve', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'RESOLVED', toStatusKey: 'CLOSED', label: 'Close', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'CANCELLED', label: 'Cancel', fromPort: 'BOTTOM_LEFT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'CANCELLED', label: 'Cancel', fromPort: 'LEFT_BOTTOM', toPort: 'RIGHT_BOTTOM' },
      { fromStatusKey: 'CANCELLED', toStatusKey: 'OPEN', label: 'Reopen', fromPort: 'TOP_CENTER', toPort: 'LEFT_BOTTOM' },
      { fromStatusKey: 'RESOLVED', toStatusKey: 'OPEN', label: 'Reopen', fromPort: 'TOP_RIGHT', toPort: 'RIGHT_CENTER' },
    ],
  },
  {
    name: 'DEFAULT: Project & Planning Workflow',
    description: 'Suitable for milestones, actions, or risks with review and closure checkpoints',
    // Graph captured from local Postgres: `DEFAULT: Project & Planning Workflow` latest PUBLISHED (v3) (2026-05-14).
    nodes: [
      { statusKey: null, posX: 240, posY: -30 },
      { statusKey: 'TODO', posX: 405, posY: 90, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 390, posY: 240, isGlobalEntry: true },
      { statusKey: 'ON_HOLD', posX: -30, posY: 240, isGlobalEntry: true },
      { statusKey: 'IN_REVIEW', posX: 360, posY: 405, isGlobalEntry: true },
      { statusKey: 'COMPLETED', posX: 360, posY: 585, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'TODO', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'TODO', toStatusKey: 'IN_PROGRESS', label: 'Start work', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'ON_HOLD', label: 'Pause', fromPort: 'LEFT_BOTTOM', toPort: 'RIGHT_BOTTOM' },
      { fromStatusKey: 'ON_HOLD', toStatusKey: 'IN_PROGRESS', label: 'Resume', fromPort: 'RIGHT_TOP', toPort: 'LEFT_TOP' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'IN_REVIEW', label: 'Submit for review', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'IN_PROGRESS', label: 'Rework', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'COMPLETED', label: 'Approve', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'COMPLETED', toStatusKey: 'IN_REVIEW', label: 'Request changes', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
    ],
  },
  {
    name: 'DEFAULT: Simplified Universal Workflow',
    description: 'Minimal three-state workflow for any activity type',
    // Graph captured from local Postgres: `DEFAULT: Simplified Universal Workflow` latest PUBLISHED (v2) (2026-05-14).
    nodes: [
      { statusKey: null, posX: 120, posY: 45 },
      { statusKey: 'OPEN', posX: 270, posY: 195, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 300, posY: 345, isGlobalEntry: true },
      { statusKey: 'WAITING', posX: -75, posY: 345, isGlobalEntry: true },
      { statusKey: 'BLOCKED', posX: 600, posY: 345, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 315, posY: 495, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'OPEN', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'IN_PROGRESS', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'WAITING', fromPort: 'LEFT_CENTER', toPort: 'RIGHT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'DONE', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
    ],
  },
  {
    name: 'DEFAULT: Task Workflow',
    description: 'Simple task management workflow with To Do, In Progress, and Done states',
    // Graph captured from local Postgres: `DEV: Task Workflow` latest PUBLISHED (v2) → canonical DEFAULT seed name (2026-05-14).
    nodes: [
      { statusKey: null, posX: 150, posY: -90 },
      { statusKey: 'TODO', posX: 300, posY: 15, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 285, posY: 165, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 570, posY: 90, isGlobalEntry: true },
    ],
    transitions: [{ fromStatusKey: null, toStatusKey: 'TODO', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' }],
  },
  MOBA_AGENT_TASK_WORKFLOW,
  // NG-775 — named copies of existing graphs for Ops / BizDev / Marketing DEFAULT schemes
  {
    name: 'DEFAULT: Ops Service Workflow',
    description: 'Operations incident/request flow (copy of Service Desk Workflow)',
    nodes: [
      { statusKey: null, posX: 105, posY: 75 },
      { statusKey: 'OPEN', posX: 300, posY: 200 },
      { statusKey: 'IN_PROGRESS', posX: 330, posY: 435 },
      { statusKey: 'WAITING_FOR_CUSTOMER', posX: 720, posY: 435 },
      { statusKey: 'CANCELLED', posX: -45, posY: 435 },
      { statusKey: 'RESOLVED', posX: 420, posY: 645 },
      { statusKey: 'CLOSED', posX: 795, posY: 645 },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'OPEN', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'IN_PROGRESS', label: 'Start work', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'WAITING_FOR_CUSTOMER', label: 'Wait for customer', fromPort: 'RIGHT_BOTTOM', toPort: 'LEFT_BOTTOM' },
      { fromStatusKey: 'WAITING_FOR_CUSTOMER', toStatusKey: 'IN_PROGRESS', label: 'Customer responded', fromPort: 'LEFT_TOP', toPort: 'RIGHT_TOP' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'RESOLVED', label: 'Resolve', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'RESOLVED', toStatusKey: 'CLOSED', label: 'Close', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'CANCELLED', label: 'Cancel', fromPort: 'BOTTOM_LEFT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'CANCELLED', label: 'Cancel', fromPort: 'LEFT_BOTTOM', toPort: 'RIGHT_BOTTOM' },
      { fromStatusKey: 'CANCELLED', toStatusKey: 'OPEN', label: 'Reopen', fromPort: 'TOP_CENTER', toPort: 'LEFT_BOTTOM' },
      { fromStatusKey: 'RESOLVED', toStatusKey: 'OPEN', label: 'Reopen', fromPort: 'TOP_RIGHT', toPort: 'RIGHT_CENTER' },
    ],
  },
  {
    name: 'DEFAULT: Ops Task Workflow',
    description: 'Operations task flow (copy of Simplified Universal Workflow)',
    nodes: [
      { statusKey: null, posX: 120, posY: 45 },
      { statusKey: 'OPEN', posX: 270, posY: 195, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 300, posY: 345, isGlobalEntry: true },
      { statusKey: 'WAITING', posX: -75, posY: 345, isGlobalEntry: true },
      { statusKey: 'BLOCKED', posX: 600, posY: 345, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 315, posY: 495, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'OPEN', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'IN_PROGRESS', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'WAITING', fromPort: 'LEFT_CENTER', toPort: 'RIGHT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'DONE', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
    ],
  },
  {
    name: 'DEFAULT: BizDev Workflow',
    description: 'Business development partner/opportunity flow (copy of Simplified Universal Workflow)',
    nodes: [
      { statusKey: null, posX: 120, posY: 45 },
      { statusKey: 'OPEN', posX: 270, posY: 195, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 300, posY: 345, isGlobalEntry: true },
      { statusKey: 'WAITING', posX: -75, posY: 345, isGlobalEntry: true },
      { statusKey: 'BLOCKED', posX: 600, posY: 345, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 315, posY: 495, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'OPEN', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'OPEN', toStatusKey: 'IN_PROGRESS', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'WAITING', fromPort: 'LEFT_CENTER', toPort: 'RIGHT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'DONE', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
    ],
  },
  {
    name: 'DEFAULT: Marketing Workflow',
    description: 'Marketing campaign/content/event flow (copy of Software Delivery Workflow)',
    nodes: [
      { statusKey: null, posX: 150, posY: 60 },
      { statusKey: 'TODO', posX: 315, posY: 210, isGlobalEntry: true },
      { statusKey: 'IN_PROGRESS', posX: 300, posY: 390, isGlobalEntry: true },
      { statusKey: 'BLOCKED', posX: 645, posY: 390, isGlobalEntry: true },
      { statusKey: 'IN_REVIEW', posX: 270, posY: 555, isGlobalEntry: true },
      { statusKey: 'REOPENED', posX: -90, posY: 555, isGlobalEntry: true },
      { statusKey: 'DONE', posX: 315, posY: 720, isGlobalEntry: true },
      { statusKey: 'CANCELLED', posX: 585, posY: 720, isGlobalEntry: true },
    ],
    transitions: [
      { fromStatusKey: null, toStatusKey: 'TODO', fromPort: 'BOTTOM_CENTER', toPort: 'LEFT_CENTER' },
      { fromStatusKey: 'TODO', toStatusKey: 'IN_PROGRESS', label: 'Start work', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'BLOCKED', fromPort: 'RIGHT_TOP', toPort: 'LEFT_TOP' },
      { fromStatusKey: 'BLOCKED', toStatusKey: 'IN_PROGRESS', fromPort: 'LEFT_BOTTOM', toPort: 'RIGHT_BOTTOM' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'IN_REVIEW', label: 'Submit for review', fromPort: 'BOTTOM_RIGHT', toPort: 'TOP_RIGHT' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'DONE', label: 'Approve', fromPort: 'BOTTOM_CENTER', toPort: 'TOP_CENTER' },
      { fromStatusKey: 'IN_REVIEW', toStatusKey: 'IN_PROGRESS', label: 'Request changes', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
      { fromStatusKey: 'REOPENED', toStatusKey: 'IN_PROGRESS', label: 'Resume work', fromPort: 'TOP_RIGHT', toPort: 'LEFT_TOP' },
      { fromStatusKey: 'DONE', toStatusKey: 'REOPENED', label: 'Reopen', fromPort: 'LEFT_CENTER', toPort: 'BOTTOM_RIGHT' },
      { fromStatusKey: 'IN_PROGRESS', toStatusKey: 'TODO', label: 'Return to backlog', fromPort: 'TOP_LEFT', toPort: 'BOTTOM_LEFT' },
    ],
  },
];

function statusKeyLabel(statusKey: string | null): string {
  return statusKey ?? '(START)';
}

function flowDefinitionFingerprint(flowDef: FlowDefinition): string {
  const nodes = flowDef.nodes
    .map((n) => `${statusKeyLabel(n.statusKey)}:${n.posX},${n.posY}:${Boolean(n.isGlobalEntry)}`)
    .sort()
    .join('|');
  const transitions = flowDef.transitions
    .map(
      (t) =>
        `${statusKeyLabel(t.fromStatusKey)}->${t.toStatusKey}:${t.fromPort ?? ''}:${t.toPort ?? ''}:${t.label ?? ''}`,
    )
    .sort()
    .join('|');
  return `${nodes};;${transitions}`;
}

async function publishedFlowFingerprint(flowVersionId: string): Promise<string | null> {
  const nodes = await prisma.activityFlowNodeVersion.findMany({
    where: { flowVersionId },
    include: { status: { select: { key: true } } },
  });
  const transitions = await prisma.activityFlowTransitionVersion.findMany({
    where: { flowVersionId },
    include: {
      fromNode: { include: { status: { select: { key: true } } } },
      toNode: { include: { status: { select: { key: true } } } },
    },
  });

  if (nodes.length === 0) {
    return null;
  }

  const nodePart = nodes
    .map((n) => {
      const key = n.isInitial ? '(START)' : (n.status?.key ?? '?');
      return `${key}:${n.posX},${n.posY}:${Boolean(n.isGlobalEntry)}`;
    })
    .sort()
    .join('|');

  const transitionPart = transitions
    .map((t) => {
      const fromKey = t.fromNode.isInitial ? '(START)' : (t.fromNode.status?.key ?? '?');
      const toKey = t.toNode.status?.key ?? '?';
      return `${fromKey}->${toKey}:${t.fromPort}:${t.toPort}:${t.label}`;
    })
    .sort()
    .join('|');

  return `${nodePart};;${transitionPart}`;
}

async function populateFlowVersion(
  flowVersionId: string,
  flowDef: FlowDefinition,
): Promise<Map<string | null, string>> {
  const nodeIdMap = new Map<string | null, string>();

  for (const nodeDef of flowDef.nodes) {
    const statusId = nodeDef.statusKey
      ? (await prisma.activityStatus.findUnique({ where: { key: nodeDef.statusKey } }))?.id
      : null;

    if (nodeDef.statusKey && !statusId) {
      console.warn(`  ⚠️  Status ${nodeDef.statusKey} not found, skipping node`);
      continue;
    }

    const node = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId,
        statusId,
        isInitial: nodeDef.statusKey === null,
        isGlobalEntry: nodeDef.statusKey === null ? false : Boolean(nodeDef.isGlobalEntry),
        label: nodeDef.label || '',
        description: statusId
          ? (await prisma.activityStatus.findUnique({ where: { id: statusId } }))?.defaultDescription || ''
          : 'Start',
        posX: nodeDef.posX,
        posY: nodeDef.posY,
      },
    });

    nodeIdMap.set(nodeDef.statusKey, node.id);
  }

  for (const transDef of flowDef.transitions) {
    const fromNodeId = nodeIdMap.get(transDef.fromStatusKey);
    const toNodeId = nodeIdMap.get(transDef.toStatusKey);

    if (!fromNodeId || !toNodeId) {
      console.warn(`  ⚠️  Transition ${transDef.fromStatusKey} → ${transDef.toStatusKey} missing nodes, skipping`);
      continue;
    }

    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId,
        fromNodeId,
        toNodeId,
        fromPort: (transDef.fromPort || 'RIGHT_CENTER') as any,
        toPort: (transDef.toPort || 'LEFT_CENTER') as any,
        label: transDef.label || '',
        style: 'SOLID',
      },
    });
  }

  return nodeIdMap;
}

async function replaceDraftFromPublished(flowId: string, publishedVersionId: string, draftVersionId: string) {
  const publishedNodes = await prisma.activityFlowNodeVersion.findMany({
    where: { flowVersionId: publishedVersionId },
  });
  const publishedTransitions = await prisma.activityFlowTransitionVersion.findMany({
    where: { flowVersionId: publishedVersionId },
  });

  await prisma.activityFlowTransitionVersion.deleteMany({ where: { flowVersionId: draftVersionId } });
  await prisma.activityFlowNodeVersion.deleteMany({ where: { flowVersionId: draftVersionId } });

  const nodeIdMap = new Map<string, string>();
  for (const node of publishedNodes) {
    const newNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: draftVersionId,
        statusId: node.statusId,
        isInitial: node.isInitial,
        isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
        label: node.label,
        description: node.description,
        posX: node.posX,
        posY: node.posY,
      },
    });
    nodeIdMap.set(node.id, newNode.id);
  }

  for (const transition of publishedTransitions) {
    const newFromNodeId = nodeIdMap.get(transition.fromNodeId);
    const newToNodeId = nodeIdMap.get(transition.toNodeId);
    if (!newFromNodeId || !newToNodeId) {
      continue;
    }
    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId: draftVersionId,
        fromNodeId: newFromNodeId,
        toNodeId: newToNodeId,
        fromPort: transition.fromPort,
        toPort: transition.toPort,
        label: transition.label,
        style: transition.style,
      },
    });
  }

  await prisma.activityFlow.update({
    where: { id: flowId },
    data: { currentDraftVersionId: draftVersionId },
  });
}

/** NG-724-P5-D Ph3: bump published version when seed layout differs from DB. */
export async function syncMobaAgentWorkflowLayoutIfNeeded(): Promise<boolean> {
  const flow = await prisma.activityFlow.findFirst({
    where: { name: MOBA_AGENT_TASK_WORKFLOW_NAME },
  });
  if (!flow?.latestPublishedVersionId) {
    return false;
  }

  const target = flowDefinitionFingerprint(MOBA_AGENT_TASK_WORKFLOW);
  const current = await publishedFlowFingerprint(flow.latestPublishedVersionId);
  if (current === target) {
    console.log(`  → MOBA workflow layout already current (${flow.name})`);
    return false;
  }

  const newVersionNumber = flow.latestPublishedVersionNumber + 1;
  const newVersion = await prisma.activityFlowVersion.create({
    data: {
      flowId: flow.id,
      versionNumber: newVersionNumber,
      status: 'PUBLISHED',
      publishedAt: new Date(),
    },
  });

  await populateFlowVersion(newVersion.id, MOBA_AGENT_TASK_WORKFLOW);

  await prisma.activityFlow.update({
    where: { id: flow.id },
    data: {
      latestPublishedVersionNumber: newVersionNumber,
      latestPublishedVersionId: newVersion.id,
      description: MOBA_AGENT_TASK_WORKFLOW.description,
    },
  });

  let draftVersionId = flow.currentDraftVersionId;
  if (!draftVersionId) {
    const v0 = await prisma.activityFlowVersion.create({
      data: { flowId: flow.id, versionNumber: 0, status: 'DRAFT' },
    });
    draftVersionId = v0.id;
  }

  await replaceDraftFromPublished(flow.id, newVersion.id, draftVersionId);

  console.log(
    `  ✓ Synced MOBA workflow layout: ${flow.name} v${newVersionNumber} published (${MOBA_AGENT_TASK_WORKFLOW.nodes.length} nodes, ${MOBA_AGENT_TASK_WORKFLOW.transitions.length} transitions)`,
  );
  return true;
}

export async function seedActivityFlows() {
  console.log('🌱 Seeding default activity flows...');

  for (const flowDef of defaultFlows) {
    // Check if flow already exists
    const existing = await prisma.activityFlow.findFirst({
      where: { name: flowDef.name },
    });

    if (existing) {
      console.log(`  → Flow already exists: ${flowDef.name}`);
      continue;
    }

    // 1. Create flow
    const flow = await prisma.activityFlow.create({
      data: {
        name: flowDef.name,
        description: flowDef.description,
      },
    });

    // 2. Create v1 PUBLISHED version
    const v1 = await prisma.activityFlowVersion.create({
      data: {
        flowId: flow.id,
        versionNumber: 1,
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });

    // 3. Create nodes in v1 and build lookup
    const v1NodeIdMap = new Map<string | null, string>();

    for (const nodeDef of flowDef.nodes) {
      const statusId = nodeDef.statusKey
        ? (await prisma.activityStatus.findUnique({ where: { key: nodeDef.statusKey } }))?.id
        : null;

      if (nodeDef.statusKey && !statusId) {
        console.warn(`  ⚠️  Status ${nodeDef.statusKey} not found, skipping node`);
        continue;
      }

      const node = await prisma.activityFlowNodeVersion.create({
        data: {
          flowVersionId: v1.id,
          statusId,
          isInitial: nodeDef.statusKey === null,
          isGlobalEntry: nodeDef.statusKey === null ? false : Boolean(nodeDef.isGlobalEntry),
          label: nodeDef.label || '',
          description: statusId
            ? (await prisma.activityStatus.findUnique({ where: { id: statusId } }))?.defaultDescription || ''
            : 'Start',
          posX: nodeDef.posX,
          posY: nodeDef.posY,
        },
      });

      v1NodeIdMap.set(nodeDef.statusKey, node.id);
    }

    // 4. Create transitions in v1
    for (const transDef of flowDef.transitions) {
      const fromNodeId = v1NodeIdMap.get(transDef.fromStatusKey);
      const toNodeId = v1NodeIdMap.get(transDef.toStatusKey);

      if (!fromNodeId || !toNodeId) {
        console.warn(`  ⚠️  Transition ${transDef.fromStatusKey} → ${transDef.toStatusKey} missing nodes, skipping`);
        continue;
      }

      await prisma.activityFlowTransitionVersion.create({
        data: {
          flowVersionId: v1.id,
          fromNodeId,
          toNodeId,
          fromPort: (transDef.fromPort || 'RIGHT_CENTER') as any,
          toPort: (transDef.toPort || 'LEFT_CENTER') as any,
          label: transDef.label || '',
          style: 'SOLID',
        },
      });
    }

    // 5. Create v0 DRAFT (clone of v1)
    const v0 = await prisma.activityFlowVersion.create({
      data: {
        flowId: flow.id,
        versionNumber: 0,
        status: 'DRAFT',
      },
    });

    // Clone nodes to v0
    const v0NodeIdMap = new Map<string | null, string>();

    for (const nodeDef of flowDef.nodes) {
      const statusId = nodeDef.statusKey
        ? (await prisma.activityStatus.findUnique({ where: { key: nodeDef.statusKey } }))?.id
        : null;

      const node = await prisma.activityFlowNodeVersion.create({
        data: {
          flowVersionId: v0.id,
          statusId,
          isInitial: nodeDef.statusKey === null,
          isGlobalEntry: nodeDef.statusKey === null ? false : Boolean(nodeDef.isGlobalEntry),
          label: nodeDef.label || '',
          description: statusId
            ? (await prisma.activityStatus.findUnique({ where: { id: statusId } }))?.defaultDescription || ''
            : 'Start',
          posX: nodeDef.posX,
          posY: nodeDef.posY,
        },
      });

      v0NodeIdMap.set(nodeDef.statusKey, node.id);
    }

    // Clone transitions to v0
    for (const transDef of flowDef.transitions) {
      const fromNodeId = v0NodeIdMap.get(transDef.fromStatusKey);
      const toNodeId = v0NodeIdMap.get(transDef.toStatusKey);

      if (!fromNodeId || !toNodeId) {
        continue;
      }

      await prisma.activityFlowTransitionVersion.create({
        data: {
          flowVersionId: v0.id,
          fromNodeId,
          toNodeId,
          fromPort: (transDef.fromPort || 'RIGHT_CENTER') as any,
          toPort: (transDef.toPort || 'LEFT_CENTER') as any,
          label: transDef.label || '',
          style: 'SOLID',
        },
      });
    }

    // 6. Update flow pointers
    await prisma.activityFlow.update({
      where: { id: flow.id },
      data: {
        latestPublishedVersionNumber: 1,
        latestPublishedVersionId: v1.id,
        currentDraftVersionId: v0.id,
      },
    });

    console.log(`  ✓ Created flow: ${flowDef.name} (v1 published + v0 draft, ${flowDef.nodes.length} nodes, ${flowDef.transitions.length} transitions)`);
  }

  await syncMobaAgentWorkflowLayoutIfNeeded();

  console.log('✅ Activity flows seeded');
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  seedActivityFlows()
    .then(() => {
      console.log('✅ Seed completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Seed failed:', error);
      process.exit(1);
    });
}
