import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { buildSettingsCopyName } from '../../../shared/utils/settings-copy-suffix.js';

type FlowVersionGraph = {
  definitionJson: Prisma.JsonValue;
  nodes: Array<{
    id: string;
    statusId: string | null;
    isInitial: boolean;
    isGlobalEntry: boolean;
    label: string | null;
    description: string | null;
    posX: number;
    posY: number;
  }>;
  transitions: Array<{
    fromNodeId: string;
    toNodeId: string;
    fromPort: Prisma.ActivityFlowTransitionVersionCreateInput['fromPort'];
    toPort: Prisma.ActivityFlowTransitionVersionCreateInput['toPort'];
    label: string | null;
    style: Prisma.ActivityFlowTransitionVersionCreateInput['style'];
  }>;
};

async function cloneVersionGraph(
  sourceVersion: FlowVersionGraph,
  _targetFlowId: string,
  targetVersionId: string,
): Promise<void> {
  const nodeIdMap = new Map<string, string>();
  for (const node of sourceVersion.nodes) {
    const clonedNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: targetVersionId,
        statusId: node.statusId,
        isInitial: node.isInitial,
        isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
        label: node.label ?? undefined,
        description: node.description ?? undefined,
        posX: node.posX,
        posY: node.posY,
      },
    });
    nodeIdMap.set(node.id, clonedNode.id);
  }

  for (const transition of sourceVersion.transitions) {
    const fromNodeId = nodeIdMap.get(transition.fromNodeId);
    const toNodeId = nodeIdMap.get(transition.toNodeId);
    if (!fromNodeId || !toNodeId) continue;
    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId: targetVersionId,
        fromNodeId,
        toNodeId,
        fromPort: transition.fromPort,
        toPort: transition.toPort,
        label: transition.label ?? undefined,
        style: transition.style,
      },
    });
  }
}

/**
 * Deep-clone an ActivityFlow graph (nodes + transitions) into a new flow row.
 * Prefers latest PUBLISHED version; falls back to current DRAFT (v0).
 */
export async function cloneActivityFlowById(sourceFlowId: string): Promise<{ id: string; name: string }> {
  const source = await prisma.activityFlow.findUnique({
    where: { id: sourceFlowId },
    include: {
      versions: {
        include: { nodes: true, transitions: true },
        orderBy: { versionNumber: 'desc' },
      },
    },
  });

  if (!source) {
    throw new Error('Activity flow not found');
  }

  const published = source.versions.find((v) => v.status === 'PUBLISHED');
  const draft = source.versions.find((v) => v.status === 'DRAFT' && v.versionNumber === 0);
  const sourceVersion = published ?? draft ?? source.versions[0];

  if (!sourceVersion) {
    throw new Error('Activity flow has no version to clone');
  }

  const clonedName = buildSettingsCopyName(source.name);

  const clonedFlow = await prisma.activityFlow.create({
    data: {
      name: clonedName,
      description: source.description,
      latestPublishedVersionNumber: 0,
      currentDraftVersionId: null,
    },
  });

  const v0 = await prisma.activityFlowVersion.create({
    data: {
      flowId: clonedFlow.id,
      versionNumber: 0,
      status: 'DRAFT',
      definitionJson: sourceVersion.definitionJson as Prisma.InputJsonValue,
    },
  });

  await cloneVersionGraph(sourceVersion, clonedFlow.id, v0.id);

  let latestPublishedVersionNumber = 0;
  let latestPublishedVersionId: string | null = null;

  if (published) {
    const v1 = await prisma.activityFlowVersion.create({
      data: {
        flowId: clonedFlow.id,
        versionNumber: 1,
        status: 'PUBLISHED',
        definitionJson: published.definitionJson as Prisma.InputJsonValue,
        publishedAt: new Date(),
      },
    });
    await cloneVersionGraph(published, clonedFlow.id, v1.id);
    latestPublishedVersionNumber = 1;
    latestPublishedVersionId = v1.id;
  }

  await prisma.activityFlow.update({
    where: { id: clonedFlow.id },
    data: {
      currentDraftVersionId: v0.id,
      latestPublishedVersionNumber,
      latestPublishedVersionId,
    },
  });

  return { id: clonedFlow.id, name: clonedName };
}
