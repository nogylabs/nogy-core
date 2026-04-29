import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// Get workspace preferences
router.get('/:id/preferences', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const preferences = await prisma.workspacePreference.findMany({
      where: { workspaceId: id },
      select: {
        preferenceType: true,
        preferenceValue: true,
      },
    });

    const result: any = {};
    preferences.forEach((pref) => {
      result[pref.preferenceType] = pref.preferenceValue;
    });

    res.json(result);
  } catch (error) {
    console.error('Get workspace preferences error:', error);
    res.status(500).json({ error: 'Failed to fetch workspace preferences' });
  }
});

// Update workspace preferences
router.patch('/:id/preferences', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { preferenceType, preferenceValue } = req.body;

    if (!preferenceType) {
      return res.status(400).json({ error: 'preferenceType is required' });
    }

    const preference = await prisma.workspacePreference.upsert({
      where: {
        workspaceId_preferenceType: {
          workspaceId: id,
          preferenceType,
        },
      },
      update: {
        preferenceValue,
      },
      create: {
        workspaceId: id,
        preferenceType,
        preferenceValue,
      },
    });

    res.json(preference);
  } catch (error) {
    console.error('Update workspace preferences error:', error);
    res.status(500).json({ error: 'Failed to update workspace preferences' });
  }
});

// GET /api/workspaces/:workspaceId/boards - Get all boards for a workspace
router.get('/:workspaceId/boards', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;

    const boards = await prisma.board.findMany({
      where: {
        workspaceId,
        archived: false,
      },
      select: {
        id: true,
        name: true,
        type: true,
        workspaceId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(boards);
  } catch (error: any) {
    console.error('Get workspace boards error:', error);
    res.status(500).json({ error: 'Failed to fetch boards' });
  }
});

// GET /api/workspaces/:workspaceId/workflow-statuses - Get all unique statuses from workflows
router.get('/:workspaceId/workflow-statuses', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;

    // Load assigned flows for this workspace's flow schema
    const schema = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        activityFlowSchema: {
          select: {
            assignments: {
              select: {
                flow: {
                  select: {
                    id: true,
                    latestPublishedVersionId: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!schema?.activityFlowSchema) {
      return res.json([]);
    }

    // Union of statuses across latest published version of each assigned flow
    const statusIdSet = new Set<string>();
    const flows = schema.activityFlowSchema.assignments.map((a) => a.flow).filter(Boolean) as Array<{ id: string; latestPublishedVersionId: string | null }>;

    for (const flow of flows) {
      const versionId = flow.latestPublishedVersionId;
      if (!versionId) continue;
      const version = await prisma.activityFlowVersion.findUnique({
        where: { id: versionId },
        select: {
          nodes: {
            select: { statusId: true },
          },
        },
      });
      if (!version) continue;
      for (const node of version.nodes) {
        if (node.statusId) statusIdSet.add(node.statusId);
      }
    }

    const uniqueStatusIds = Array.from(statusIdSet);
    if (uniqueStatusIds.length === 0) return res.json([]);

    const statuses = await prisma.activityStatus.findMany({
      where: { id: { in: uniqueStatusIds } },
      select: {
        id: true,
        key: true,
        name: true,
        color: true,
        category: true,
      },
      orderBy: { name: 'asc' },
    });

    // Ensure uniqueness by id (defensive) and return
    const seen = new Set<string>();
    const unique = statuses.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
    res.json(unique);
  } catch (error: any) {
    console.error('Get workflow statuses error:', error);
    res.status(500).json({ error: 'Failed to fetch workflow statuses' });
  }
});

export default router;
