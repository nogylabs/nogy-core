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
];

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
