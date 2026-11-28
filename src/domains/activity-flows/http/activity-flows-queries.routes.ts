import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// Get all activity flows
router.get('/', async (req, res) => {
  try {
    const flows = await prisma.activityFlow.findMany({
      include: {
        _count: {
          select: {
            versions: true,
            assignments: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Transform to include hasDraft flag
    // hasDraft = true when v0 draft is different from latest published version
    const flowsWithDraft = await Promise.all(flows.map(async (flow: any) => {
      let hasDraft = false;
      
      if (flow.currentDraftVersionId && flow.latestPublishedVersionId) {
        // Compare v0 draft with latest published (exclude IDs, just compare content)
        const draftNodes = await prisma.activityFlowNodeVersion.findMany({
          where: { flowVersionId: flow.currentDraftVersionId },
          select: {
            statusId: true,
            isInitial: true,
            isGlobalEntry: true,
            posX: true,
            posY: true,
            label: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        
        const publishedNodes = await prisma.activityFlowNodeVersion.findMany({
          where: { flowVersionId: flow.latestPublishedVersionId },
          select: {
            statusId: true,
            isInitial: true,
            isGlobalEntry: true,
            posX: true,
            posY: true,
            label: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        
        const draftTransitions = await prisma.activityFlowTransitionVersion.findMany({
          where: { flowVersionId: flow.currentDraftVersionId },
          select: { label: true, fromPort: true, toPort: true },
          orderBy: { createdAt: 'asc' },
        });
        
        const publishedTransitions = await prisma.activityFlowTransitionVersion.findMany({
          where: { flowVersionId: flow.latestPublishedVersionId },
          select: { label: true, fromPort: true, toPort: true },
          orderBy: { createdAt: 'asc' },
        });
        
        // Compare content (excluding IDs)
        hasDraft = 
          draftNodes.length !== publishedNodes.length ||
          draftTransitions.length !== publishedTransitions.length ||
          JSON.stringify(draftNodes) !== JSON.stringify(publishedNodes) ||
          JSON.stringify(draftTransitions) !== JSON.stringify(publishedTransitions);
      } else if (flow.currentDraftVersionId && !flow.latestPublishedVersionId) {
        // Never published, so always has draft
        hasDraft = true;
      }
      
      return {
        ...flow,
        hasDraft,
        usageCount: flow._count?.assignments || 0,
      };
    }));

    res.json(flowsWithDraft);
  } catch (error) {
    console.error('Get flows error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Get flow by ID with full graph (loads v0 draft or specific version)
router.get('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { version } = req.query;
    
    const flow = await prisma.activityFlow.findUnique({
      where: { id },
    });

    if (!flow) {
      return res.status(404).json({ success: false, message: 'Flow not found' });
    }

    // Determine which version to load
    let versionId: string | null = null;
    if (version && typeof version === 'string') {
      const versionNumber = parseInt(version, 10);
      const flowVersion = await prisma.activityFlowVersion.findFirst({
        where: { flowId: id, versionNumber },
      });
      versionId = flowVersion?.id || null;
    } else {
      // Default: load v0 draft
      versionId = flow.currentDraftVersionId;
    }

    if (!versionId) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }

    // Load nodes and transitions for this version
    const nodes = await prisma.activityFlowNodeVersion.findMany({
      where: { flowVersionId: versionId },
      include: { status: true },
      orderBy: { createdAt: 'asc' },
    });

    const transitions = await prisma.activityFlowTransitionVersion.findMany({
      where: { flowVersionId: versionId },
      include: {
        fromNode: { include: { status: true } },
        toNode: { include: { status: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const versionRow = await prisma.activityFlowVersion.findUnique({
      where: { id: versionId },
      select: { versionNumber: true, status: true },
    });

    res.json({
      ...flow,
      nodes,
      transitions,
      currentVersionId: versionId,
      versionNumber: versionRow?.versionNumber,
      isDraft: versionRow?.status === 'DRAFT',
    });
  } catch (error) {
    console.error('Get flow error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Get all versions of a flow
router.get('/:id/versions', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const versions = await prisma.activityFlowVersion.findMany({
      where: { flowId: id },
      include: {
        publishedBy: {
          select: { id: true, fullName: true },
        },
        lastEditedBy: {
          select: { id: true, fullName: true },
        },
      },
      orderBy: { versionNumber: 'desc' },
    });

    res.json(versions);
  } catch (error) {
    console.error('Get versions error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/workspace-settings/activity-flows/:id/usage - Usage in flow schemas
router.get('/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const schemas = await prisma.activityFlowSchema.findMany({
      where: {
        assignments: {
          some: { flowId: id },
        },
      },
      select: { id: true, name: true },
      orderBy: { updatedAt: 'desc' },
    });

    return res.json({ schemas });
  } catch (error) {
    console.error('Get flow usage error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
