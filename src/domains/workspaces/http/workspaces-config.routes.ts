import { boardPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { isDefaultAssigneeFilterCurrentUser } from '../../boards/shared/kanban-board-configuration.js';
import { assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getWorkspaceSprintFieldContext } from '../../activities/services/activity-sprint-field.service.js';
import { SprintServiceError } from '../../boards/shared/sprints.service.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

// Get workspace preferences
router.get('/:id/preferences', async (req: any, res) => {
  try {
    const { id } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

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
router.patch('/:id/preferences', async (req: any, res) => {
  try {
    const { id } = req.params;
    const { preferenceType, preferenceValue } = req.body;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const mayEdit = await can(req.user.userId, req.user.globalRole, id, 'EDIT_ACTIVITIES');
    if (!mayEdit) {
      return res.status(403).json({ error: 'Access denied' });
    }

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

function statusIdsFromColumnMappings(columns: { statusMappings: { statusId: string }[] }[]): string[] {
  const ids = new Set<string>();
  for (const col of columns) {
    for (const m of col.statusMappings ?? []) {
      if (typeof m.statusId === 'string' && m.statusId.length > 0) ids.add(m.statusId);
    }
  }
  return [...ids];
}

// GET /api/workspaces/:workspaceId/sprint-field-context — Create Activity SprintFieldSelector (NG-760)
router.get('/:workspaceId/sprint-field-context', async (req: any, res) => {
  try {
    const { workspaceId } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }
    const value = await getWorkspaceSprintFieldContext(workspaceId);
    return res.json({ value });
  } catch (err) {
    if (err instanceof SprintServiceError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('sprint-field-context error:', err);
    return res.status(500).json({ error: 'Failed to load sprint field context' });
  }
});

// GET /api/workspaces/:workspaceId/boards - Get all boards for a workspace
router.get('/:workspaceId/boards', async (req: any, res) => {
  try {
    const { workspaceId } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, slug: true, lifecycleStatus: true },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    if (workspace.lifecycleStatus === 'ARCHIVED') {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const boards = await prisma.board.findMany({
      where: {
        workspaceId,
        archived: false,
      },
      select: {
        id: true,
        name: true,
        routeCode: true,
        type: true,
        workspaceId: true,
        configuration: true,
        createdAt: true,
        updatedAt: true,
        columns: {
          select: {
            statusMappings: { select: { statusId: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const statusToBoardIds = new Map<string, string[]>();
    for (const b of boards) {
      const statusIds = statusIdsFromColumnMappings(b.columns);
      for (const sid of statusIds) {
        const list = statusToBoardIds.get(sid);
        if (list) list.push(b.id);
        else statusToBoardIds.set(sid, [b.id]);
      }
    }

    const uniqueStatusIds = [...statusToBoardIds.keys()];
    const activityByBoard = new Map<string, number>();
    for (const b of boards) activityByBoard.set(b.id, 0);

    if (uniqueStatusIds.length > 0) {
      const grouped = await prisma.activity.groupBy({
        by: ['currentStatusId'],
        where: {
          workspaceId,
          currentStatusId: { in: uniqueStatusIds },
        },
        _count: { _all: true },
      });

      for (const row of grouped) {
        const boardIds = statusToBoardIds.get(row.currentStatusId);
        if (!boardIds) continue;
        const n = row._count._all;
        for (const bid of boardIds) {
          activityByBoard.set(bid, (activityByBoard.get(bid) || 0) + n);
        }
      }
    }

    const payload = boards.map((b) => ({
      canonicalPath: boardPath(workspace.slug, b.name, b.routeCode),
      id: b.id,
      name: b.name,
      type: b.type,
      workspaceId: b.workspaceId,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      activityCount: activityByBoard.get(b.id) ?? 0,
      defaultAssigneeFilterCurrentUser:
        b.type === 'KANBAN' ? isDefaultAssigneeFilterCurrentUser(b.configuration) : false,
      workspace: { name: workspace.name, slug: workspace.slug },
    }));

    res.json(payload);
  } catch (error: any) {
    console.error('Get workspace boards error:', error);
    res.status(500).json({ error: 'Failed to fetch boards' });
  }
});

// GET /api/workspaces/:workspaceId/workflow-statuses - Get all unique statuses from workflows
router.get('/:workspaceId/workflow-statuses', async (req: any, res) => {
  try {
    const { workspaceId } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const activityTypeId =
      typeof req.query.activityTypeId === 'string' && req.query.activityTypeId.trim()
        ? req.query.activityTypeId.trim()
        : null;

    // Load assigned flows for this workspace's flow schema
    const schema = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        activityFlowSchema: {
          select: {
            assignments: {
              ...(activityTypeId ? { where: { activityTypeId } } : {}),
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
