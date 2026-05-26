import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { cloneActivityFlowById } from '../services/clone-activity-flow.service.js';

const router = Router();

// Create activity flow
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, description } = req.body as {
      name?: string;
      description?: string;
    };

    if (!name) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }

    // Find the default "To Do" status
    const todoStatus = await prisma.activityStatus.findUnique({
      where: { key: 'TODO' },
    });

    if (!todoStatus) {
      return res.status(400).json({ success: false, message: 'Default "To Do" status not found. Please seed statuses first.' });
    }

    // 1. Create flow
    const flow = await prisma.activityFlow.create({
      data: {
        name,
        description: description || '',
      },
    });

    // 2. Create v0 DRAFT version
    const v0 = await prisma.activityFlowVersion.create({
      data: {
        flowId: flow.id,
        versionNumber: 0,
        status: 'DRAFT',
        lastEditedByUserId: (req as any).user.userId,
      },
    });

    // 3. Create Start node
    const startNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: v0.id,
        statusId: null,
        isInitial: true,
        description: 'Start',
        posX: 100,
        posY: 100,
      },
    });

    // 4. Create To Do node
    const todoNode = await prisma.activityFlowNodeVersion.create({
      data: {
        flowVersionId: v0.id,
        statusId: todoStatus.id,
        isInitial: false,
        description: todoStatus.defaultDescription,
        posX: 300,
        posY: 100,
      },
    });

    // 5. Create transition: Start → To Do
    await prisma.activityFlowTransitionVersion.create({
      data: {
        flowVersionId: v0.id,
        fromNodeId: startNode.id,
        fromPort: 'RIGHT_CENTER',
        toNodeId: todoNode.id,
        toPort: 'LEFT_CENTER',
        label: '',
        style: 'SOLID',
      },
    });

    // 6. Update flow to point to v0
    await prisma.activityFlow.update({
      where: { id: flow.id },
      data: {
        currentDraftVersionId: v0.id,
      },
    });

    // Return complete flow
    const nodes = await prisma.activityFlowNodeVersion.findMany({
      where: { flowVersionId: v0.id },
      include: { status: true },
    });

    const transitions = await prisma.activityFlowTransitionVersion.findMany({
      where: { flowVersionId: v0.id },
    });

    res.json({
      ...flow,
      currentDraftVersionId: v0.id,
      nodes,
      transitions,
    });
  } catch (error) {
    console.error('Create flow error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update activity flow (save draft)
router.patch('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, nodes, transitions } = req.body as {
      name?: string;
      description?: string;
      nodes?: any[];
      transitions?: any[];
    };

    // Get flow and v0 version
    const flow = await prisma.activityFlow.findUnique({
      where: { id },
    });

    if (!flow || !flow.currentDraftVersionId) {
      return res.status(404).json({ success: false, message: 'Flow or draft version not found' });
    }

    // Update flow metadata
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;

    if (Object.keys(updateData).length > 0) {
      await prisma.activityFlow.update({
        where: { id },
        data: updateData,
      });
    }

    // Update v0 nodes and transitions
    if (nodes !== undefined && transitions !== undefined) {
      const v0Id = flow.currentDraftVersionId;

      // Delete existing nodes and transitions in v0
      await prisma.activityFlowTransitionVersion.deleteMany({
        where: { flowVersionId: v0Id },
      });
      await prisma.activityFlowNodeVersion.deleteMany({
        where: { flowVersionId: v0Id },
      });

      // Create new nodes
      for (const node of nodes) {
        const isInitial = Boolean(node.isInitial);
        const isGlobalEntry = isInitial ? false : Boolean(node.isGlobalEntry);
        await prisma.activityFlowNodeVersion.create({
          data: {
            id: node.id,
            flowVersionId: v0Id,
            statusId: node.statusId,
            isInitial,
            isGlobalEntry,
            label: node.label || '',
            description: node.description || '',
            posX: node.posX || 0,
            posY: node.posY || 0,
          },
        });
      }

      // Create new transitions
      for (const transition of transitions) {
        await prisma.activityFlowTransitionVersion.create({
          data: {
            id: transition.id,
            flowVersionId: v0Id,
            fromNodeId: transition.fromNodeId,
            fromPort: transition.fromPort as any,
            toNodeId: transition.toNodeId,
            toPort: transition.toPort as any,
            label: transition.label || '',
            style: (transition.style as any) || 'SOLID',
          },
        });
      }

      // Update lastEditedBy
      await prisma.activityFlowVersion.update({
        where: { id: v0Id },
        data: {
          lastEditedByUserId: (req as any).user.userId,
        },
      });
    }

    res.json({ success: true, message: 'Draft saved' });
  } catch (error) {
    console.error('Update flow error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /:id/clone — duplicate flow graph (statuses, transitions) with timestamped name
router.post('/:id/clone', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const cloned = await cloneActivityFlowById(id);
    res.status(201).json({ success: true, id: cloned.id, name: cloned.name });
  } catch (error: any) {
    console.error('Clone activity flow error:', error);
    if (error.message === 'Activity flow not found') {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.code === 'P2002') {
      return res.status(400).json({ success: false, message: 'A flow with this name already exists' });
    }
    res.status(500).json({ success: false, message: 'Failed to clone activity flow' });
  }
});

// Publish flow (clone v0 → v(n+1))
router.post('/:id/publish', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const flow = await prisma.activityFlow.findUnique({
      where: { id },
    });

    if (!flow || !flow.currentDraftVersionId) {
      return res.status(404).json({ success: false, message: 'Flow or draft not found' });
    }

    const v0Id = flow.currentDraftVersionId;

    // Load v0 nodes and transitions
    const v0Nodes = await prisma.activityFlowNodeVersion.findMany({
      where: { flowVersionId: v0Id },
    });

    const v0Transitions = await prisma.activityFlowTransitionVersion.findMany({
      where: { flowVersionId: v0Id },
    });

    // Validation: Start node must have at least one outgoing transition
    const startNode = v0Nodes.find((n: any) => n.isInitial);
    if (!startNode) {
      return res.status(400).json({
        success: false,
        message: 'Flow must have a Start node',
      });
    }

    const startOutgoing = v0Transitions.filter((t: any) => t.fromNodeId === startNode.id);
    if (startOutgoing.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Start node must have at least one outgoing transition',
        problems: ['Start node has no outgoing transitions'],
      });
    }

    // Validation: All non-Start nodes must have at least one incoming transition
    const problems: string[] = [];
    for (const node of v0Nodes) {
      if (node.isInitial) continue;

      const incoming = v0Transitions.filter((t: any) => t.toNodeId === node.id);
      if (incoming.length === 0 && !node.isGlobalEntry) {
        const status = await prisma.activityStatus.findUnique({ where: { id: node.statusId || undefined } });
        problems.push(`Status "${status?.name || 'Unknown'}" has no incoming transitions`);
      }
    }

    if (problems.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Publish validation failed',
        problems,
      });
    }

    // Calculate new version number
    const newVersionNumber = flow.latestPublishedVersionNumber + 1;

    // Create new published version
    const newVersion = await prisma.activityFlowVersion.create({
      data: {
        flowId: flow.id,
        versionNumber: newVersionNumber,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        publishedByUserId: (req as any).user.userId,
      },
    });

    // Clone nodes to new version
    const nodeIdMap = new Map<string, string>();
    for (const node of v0Nodes) {
      const newNode = await prisma.activityFlowNodeVersion.create({
        data: {
          flowVersionId: newVersion.id,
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

    // Clone transitions to new version
    for (const transition of v0Transitions) {
      const newFromNodeId = nodeIdMap.get(transition.fromNodeId);
      const newToNodeId = nodeIdMap.get(transition.toNodeId);

      if (newFromNodeId && newToNodeId) {
        await prisma.activityFlowTransitionVersion.create({
          data: {
            flowVersionId: newVersion.id,
            fromNodeId: newFromNodeId,
            toNodeId: newToNodeId,
            fromPort: transition.fromPort,
            toPort: transition.toPort,
            label: transition.label,
            style: transition.style,
          },
        });
      }
    }

    // Update flow pointers
    await prisma.activityFlow.update({
      where: { id: flow.id },
      data: {
        latestPublishedVersionNumber: newVersionNumber,
        latestPublishedVersionId: newVersion.id,
      },
    });

    res.json({
      success: true,
      version: newVersionNumber,
      publishedAt: newVersion.publishedAt,
    });
  } catch (error) {
    console.error('Publish flow error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Reset draft (copy latest published → v0)
router.post('/:id/reset-draft', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const flow = await prisma.activityFlow.findUnique({
      where: { id },
    });

    if (!flow || !flow.latestPublishedVersionId || !flow.currentDraftVersionId) {
      return res.status(404).json({ success: false, message: 'Flow or versions not found' });
    }

    const latestPublishedId = flow.latestPublishedVersionId;
    const v0Id = flow.currentDraftVersionId;

    // Load latest published nodes and transitions
    const publishedNodes = await prisma.activityFlowNodeVersion.findMany({
      where: { flowVersionId: latestPublishedId },
    });

    const publishedTransitions = await prisma.activityFlowTransitionVersion.findMany({
      where: { flowVersionId: latestPublishedId },
    });

    // Delete v0 nodes and transitions
    await prisma.activityFlowTransitionVersion.deleteMany({
      where: { flowVersionId: v0Id },
    });
    await prisma.activityFlowNodeVersion.deleteMany({
      where: { flowVersionId: v0Id },
    });

    // Clone published → v0
    const nodeIdMap = new Map<string, string>();
    for (const node of publishedNodes) {
      const newNode = await prisma.activityFlowNodeVersion.create({
        data: {
          flowVersionId: v0Id,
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

      if (newFromNodeId && newToNodeId) {
        await prisma.activityFlowTransitionVersion.create({
          data: {
            flowVersionId: v0Id,
            fromNodeId: newFromNodeId,
            toNodeId: newToNodeId,
            fromPort: transition.fromPort,
            toPort: transition.toPort,
            label: transition.label,
            style: transition.style,
          },
        });
      }
    }

    res.json({ success: true, message: 'Draft reset to latest published version' });
  } catch (error) {
    console.error('Reset draft error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Delete activity flow
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Check if flow is assigned to any workspace via flow schema
    const assignments = await prisma.activityFlowAssignment.findMany({
      where: { flowId: id },
      include: {
        flowSchema: {
          include: {
            workspaces: {
              select: { id: true, name: true },
            },
          },
        },
        activityType: {
          select: { name: true },
        },
      },
    });

    if (assignments.length > 0) {
      // Get all versions with metadata
      const versions = await prisma.activityFlowVersion.findMany({
        where: { flowId: id },
        include: {
          publishedBy: {
            select: { fullName: true },
          },
        },
        orderBy: { versionNumber: 'desc' },
      });

      return res.status(400).json({
        success: false,
        message: `Cannot delete flow: it is assigned to ${assignments.length} activity type(s)`,
        versions: versions.map((v: any) => ({
          versionNumber: v.versionNumber,
          status: v.status,
          publishedAt: v.publishedAt,
          publishedBy: v.publishedBy?.fullName || null,
        })),
        usedBy: assignments.map((a: any) => ({
          activityType: a.activityType.name,
          flowSchema: a.flowSchema.name,
          workspaces: a.flowSchema.workspaces.map((w: any) => w.name),
        })),
      });
    }

    // Delete flow (cascade will delete versions, nodes, transitions)
    await prisma.activityFlow.delete({
      where: { id },
    });

    res.json({ success: true, message: 'Flow deleted successfully' });
  } catch (error) {
    console.error('Delete flow error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
