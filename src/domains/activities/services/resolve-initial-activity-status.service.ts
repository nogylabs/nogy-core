import prisma from '../../../platform/persistence/prisma.js';

export type InitialActivityStatusResolution = {
  id: string;
  key: string;
  category: string;
};

/**
 * Pick the status a new activity should use: first target after **Start** in the
 * workspace's published flow for this activity type (**NGB-025** / **NG-099** Ph2).
 * Returns `null` when there is no mapping or no published graph so callers can fall back to **TODO**.
 */
export async function resolveInitialActivityStatusForWorkspaceType(params: {
  workspaceId: string;
  activityTypeId: string;
}): Promise<InitialActivityStatusResolution | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: params.workspaceId },
    select: { activityFlowSchemaId: true },
  });

  if (!workspace?.activityFlowSchemaId) {
    return null;
  }

  const assignment = await prisma.activityFlowAssignment.findFirst({
    where: {
      flowSchemaId: workspace.activityFlowSchemaId,
      activityTypeId: params.activityTypeId,
    },
    orderBy: { id: 'asc' },
    include: {
      flow: { select: { latestPublishedVersionId: true } },
    },
  });

  const versionId = assignment?.flow.latestPublishedVersionId;
  if (!assignment || !versionId) {
    return null;
  }

  const version = await prisma.activityFlowVersion.findUnique({
    where: { id: versionId },
    include: {
      nodes: { include: { status: true } },
      transitions: {
        include: {
          toNode: { include: { status: true } },
        },
      },
    },
  });

  if (!version) {
    return null;
  }

  const startNode = version.nodes.find((n) => n.isInitial);
  if (!startNode) {
    return null;
  }

  const fromStart = version.transitions
    .filter((t) => t.fromNodeId === startNode.id)
    .map((t) => t.toNode)
    .filter((n) => n.statusId && n.status);

  if (fromStart.length > 0) {
    fromStart.sort((a, b) => (a.status!.key).localeCompare(b.status!.key));
    const n = fromStart[0];
    return { id: n.status!.id, key: n.status!.key, category: n.status!.category };
  }

  const anyStatusNode = version.nodes
    .filter((n) => n.statusId && n.status)
    .map((n) => n.status!);

  if (anyStatusNode.length === 0) {
    return null;
  }

  anyStatusNode.sort((a, b) => a.key.localeCompare(b.key));
  const s = anyStatusNode[0];
  return { id: s.id, key: s.key, category: s.category };
}
