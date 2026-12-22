import type { Prisma } from '@prisma/client';

/**
 * Clone a single global flow’s latest **PUBLISHED** graph to a new **`ActivityFlow`** row (v1 + v0 draft).
 * Used by **NG-099** Onboarding Desk when only one flow must be copied (not an entire flow schema).
 */
export async function clonePublishedActivityFlowWithName(
  prisma: Prisma.TransactionClient,
  sourceFlowName: string,
  targetFlowName: string
): Promise<string> {
  const flow = await prisma.activityFlow.findFirst({
    where: { name: sourceFlowName },
    include: {
      versions: {
        where: { status: 'PUBLISHED' },
        include: { nodes: true, transitions: true },
        orderBy: { versionNumber: 'desc' },
        take: 1,
      },
    },
  });

  if (!flow?.versions?.[0]) {
    throw new Error(`NG-099: no published version for flow "${sourceFlowName}"`);
  }

  const sourceVersion = flow.versions[0];

  const clonedFlow = await prisma.activityFlow.create({
    data: {
      name: targetFlowName,
      description: flow.description,
      latestPublishedVersionNumber: 0,
      currentDraftVersionId: null,
    },
  });

  const clonedVersion = await prisma.activityFlowVersion.create({
    data: {
      flowId: clonedFlow.id,
      versionNumber: 1,
      status: 'PUBLISHED',
      definitionJson: sourceVersion.definitionJson as Prisma.InputJsonValue,
      publishedByUserId: null,
      lastEditedByUserId: null,
      publishedAt: new Date(),
    },
  });

  const v0 = await prisma.activityFlowVersion.create({
    data: {
      flowId: clonedFlow.id,
      versionNumber: 0,
      status: 'DRAFT',
    },
  });

  const v0NodeIdMap = new Map<string, string>();
  for (const node of sourceVersion.nodes) {
    const clonedNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: v0.id,
        statusId: node.statusId,
        isInitial: node.isInitial,
        isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
        label: node.label,
        description: node.description,
        posX: node.posX,
        posY: node.posY,
      },
    });
    v0NodeIdMap.set(node.id, clonedNode.id);
  }

  for (const transition of sourceVersion.transitions) {
    const newFromNodeId = v0NodeIdMap.get(transition.fromNodeId);
    const newToNodeId = v0NodeIdMap.get(transition.toNodeId);
    if (!newFromNodeId || !newToNodeId) {
      console.warn(`  ⚠️  NG-099 clone: v0 transition node mapping missing`);
      throw new Error('Incomplete workspace template mapping');
    }
    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId: v0.id,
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
    where: { id: clonedFlow.id },
    data: {
      latestPublishedVersionNumber: 1,
      latestPublishedVersionId: clonedVersion.id,
      currentDraftVersionId: v0.id,
    },
  });

  const v1NodeIdMap = new Map<string, string>();
  for (const node of sourceVersion.nodes) {
    const clonedNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: clonedVersion.id,
        statusId: node.statusId,
        isInitial: node.isInitial,
        isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
        label: node.label,
        description: node.description,
        posX: node.posX,
        posY: node.posY,
      },
    });
    v1NodeIdMap.set(node.id, clonedNode.id);
  }

  for (const transition of sourceVersion.transitions) {
    const newFromNodeId = v1NodeIdMap.get(transition.fromNodeId);
    const newToNodeId = v1NodeIdMap.get(transition.toNodeId);
    if (!newFromNodeId || !newToNodeId) {
      console.warn(`  ⚠️  NG-099 clone: v1 transition node mapping missing`);
      throw new Error('Incomplete workspace template mapping');
    }
    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId: clonedVersion.id,
        fromNodeId: newFromNodeId,
        toNodeId: newToNodeId,
        fromPort: transition.fromPort,
        toPort: transition.toPort,
        label: transition.label,
        style: transition.style,
      },
    });
  }

  console.log(`  ✓ NG-099 cloned flow: ${targetFlowName} (from "${sourceFlowName}")`);
  return clonedFlow.id;
}

export async function cloneActivityFlows(
  prisma: Prisma.TransactionClient,
  sourceFlowSchemaName: string,
  workspaceKey: string
): Promise<Map<string, string>> {
  console.log(`  → Finding flows to clone from: ${sourceFlowSchemaName}`);

  const sourceSchema = await prisma.activityFlowSchema.findUnique({
    where: { name: sourceFlowSchemaName },
    include: {
      assignments: {
        include: {
          flow: {
            include: {
              versions: {
                where: {
                  status: 'PUBLISHED'
                },
                include: {
                  nodes: true,
                  transitions: true
                },
                orderBy: {
                  versionNumber: 'desc'
                },
                take: 1
              }
            }
          }
        }
      }
    }
  });

  if (!sourceSchema) {
    throw new Error(`Source Flow Schema not found: ${sourceFlowSchemaName}`);
  }

  const flowMap = new Map<string, string>();
  const uniqueFlows = new Map();

  for (const assignment of sourceSchema.assignments) {
    if (!uniqueFlows.has(assignment.flow.id)) {
      uniqueFlows.set(assignment.flow.id, assignment.flow);
    }
  }

  console.log(`  → Cloning ${uniqueFlows.size} unique flow(s)`);

  for (const [flowId, flow] of uniqueFlows) {
    const newName = `${workspaceKey}: ${flow.name.replace('DEFAULT: ', '')}`;

    const clonedFlow = await prisma.activityFlow.create({
      data: {
        name: newName,
        description: flow.description,
        latestPublishedVersionNumber: 0,
        currentDraftVersionId: null
      }
    });

    flowMap.set(flowId, clonedFlow.id);

    if (!flow.versions?.length) throw new Error('Missing published template workflow');
    {
      const sourceVersion = flow.versions[0];
      const clonedVersion = await prisma.activityFlowVersion.create({
        data: {
          flowId: clonedFlow.id,
          versionNumber: 1,
          status: 'PUBLISHED',
          definitionJson: sourceVersion.definitionJson as Prisma.InputJsonValue,
          publishedByUserId: null,
          lastEditedByUserId: null,
          publishedAt: new Date()
        }
      });

      const v0 = await prisma.activityFlowVersion.create({
        data: {
          flowId: clonedFlow.id,
          versionNumber: 0,
          status: 'DRAFT',
        }
      });

      const v0NodeIdMap = new Map<string, string>();
      for (const node of sourceVersion.nodes) {
        const clonedNode = await prisma.activityFlowNodeVersion.create({
          data: {
            flowVersionId: v0.id,
            statusId: node.statusId,
            isInitial: node.isInitial,
            isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
            label: node.label,
            description: node.description,
            posX: node.posX,
            posY: node.posY
          }
        });
        v0NodeIdMap.set(node.id, clonedNode.id);
      }

      for (const transition of sourceVersion.transitions) {
        const newFromNodeId = v0NodeIdMap.get(transition.fromNodeId);
        const newToNodeId = v0NodeIdMap.get(transition.toNodeId);

        if (!newFromNodeId || !newToNodeId) {
          console.warn(`  ⚠️  Node mapping not found for transition in v0`);
          throw new Error('Incomplete workspace template mapping');
        }

        await prisma.activityFlowTransitionVersion.create({
          data: {
            flowVersionId: v0.id,
            fromNodeId: newFromNodeId,
            toNodeId: newToNodeId,
            fromPort: transition.fromPort,
            toPort: transition.toPort,
            label: transition.label,
            style: transition.style
          }
        });
      }

      await prisma.activityFlow.update({
        where: { id: clonedFlow.id },
        data: {
          latestPublishedVersionNumber: 1,
          latestPublishedVersionId: clonedVersion.id,
          currentDraftVersionId: v0.id
        }
      });

      const v1NodeIdMap = new Map<string, string>();
      for (const node of sourceVersion.nodes) {
        const clonedNode = await prisma.activityFlowNodeVersion.create({
          data: {
            flowVersionId: clonedVersion.id,
            statusId: node.statusId,
            isInitial: node.isInitial,
            isGlobalEntry: node.isInitial ? false : Boolean(node.isGlobalEntry),
            label: node.label,
            description: node.description,
            posX: node.posX,
            posY: node.posY
          }
        });
        v1NodeIdMap.set(node.id, clonedNode.id);
      }

      for (const transition of sourceVersion.transitions) {
        const newFromNodeId = v1NodeIdMap.get(transition.fromNodeId);
        const newToNodeId = v1NodeIdMap.get(transition.toNodeId);

        if (!newFromNodeId || !newToNodeId) {
          console.warn(`  ⚠️  Node mapping not found for transition in v1`);
          throw new Error('Incomplete workspace template mapping');
        }

        await prisma.activityFlowTransitionVersion.create({
          data: {
            flowVersionId: clonedVersion.id,
            fromNodeId: newFromNodeId,
            toNodeId: newToNodeId,
            fromPort: transition.fromPort,
            toPort: transition.toPort,
            label: transition.label,
            style: transition.style
          }
        });
      }

      console.log(`  ✓ Cloned flow: ${newName} (v1 published + v0 draft, ${sourceVersion.nodes.length} nodes, ${sourceVersion.transitions.length} transitions)`);
    }
  }

  return flowMap;
}

export async function cloneFlowSchema(
  prisma: Prisma.TransactionClient,
  sourceSchemaName: string,
  workspaceKey: string,
  activityTypeSchemeId: string,
  flowMap: Map<string, string>
): Promise<string> {
  console.log(`  → Cloning Flow Schema: ${sourceSchemaName}`);

  const source = await prisma.activityFlowSchema.findUnique({
    where: { name: sourceSchemaName },
    include: {
      assignments: true
    }
  });

  if (!source) {
    throw new Error(`Source Flow Schema not found: ${sourceSchemaName}`);
  }

  const newName = `${workspaceKey}: ${source.name.replace('DEFAULT: ', '')}`;

  const cloned = await prisma.activityFlowSchema.create({
    data: {
      name: newName,
      description: source.description,
      activityTypeSchemeId,
      isDefault: false
    }
  });

  for (const assignment of source.assignments) {
    const newFlowId = flowMap.get(assignment.flowId);
    if (!newFlowId) {
      console.warn(`  ⚠️  Flow ${assignment.flowId} not found in cloned flows map`);
      throw new Error('Incomplete workspace template mapping');
    }

    await prisma.activityFlowAssignment.create({
      data: {
        flowSchemaId: cloned.id,
        activityTypeId: assignment.activityTypeId,
        flowId: newFlowId,
        pinnedVersionNumber: null
      }
    });
  }

  console.log(`  ✓ Cloned Flow Schema: ${newName}`);
  return cloned.id;
}
