import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

// Get activities for a workspace (paginated) — NG-044 workspace read gate
router.get('/:id/activities', async (req: any, res) => {
  try {
    const { id } = req.params;
    const { limit = '20', offset = '0' } = req.query;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: { activityTypeSchemeId: true },
    });

    const typeIdToLevel = new Map<string, number>();
    if (workspace?.activityTypeSchemeId) {
      const assignments = await prisma.activityTypeSchemeAssignment.findMany({
        where: {
          schemeLevel: { schemeId: workspace.activityTypeSchemeId },
        },
        include: { schemeLevel: true },
      });
      assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));
    }

    const activities = await prisma.activity.findMany({
      where: { workspaceId: id },
      select: {
        id: true,
        key: true,
        summary: true,
        rank: true,
        updatedAt: true,
        parentId: true,
        activityType: {
          select: {
            id: true,
            key: true,
            name: true,
            icon: true,
            color: true,
          },
        },
        currentStatus: {
          select: {
            key: true,
            name: true,
            color: true,
            category: true,
          },
        },
        reporter: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
        assignee: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
      orderBy: [
        { rank: 'asc' },
        { createdAt: 'desc' },
      ],
      take: parseInt(limit as string),
      skip: parseInt(offset as string),
    });

    const activitiesWithLevel = activities.map((a: any) => ({
      ...a,
      parentId: a.parentId ?? null,
      activityTypeLevel: typeIdToLevel.get(a.activityType?.id) ?? null,
    }));

    const total = await prisma.activity.count({
      where: { workspaceId: id },
    });

    res.json({
      activities: activitiesWithLevel,
      total,
      limit: parseInt(limit as string),
      offset: parseInt(offset as string),
    });
  } catch (error) {
    console.error('Get activities error:', error);
    res.status(500).json({ error: 'Failed to fetch activities' });
  }
});

// Get available activity types for workspace
router.get('/:id/activity-type-options', async (req: any, res) => {
  try {
    const { id } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        activityTypeSchemeId: true,
        activityTypeScheme: {
          include: {
            levels: {
              include: {
                assignments: {
                  include: {
                    type: {
                      select: {
                        id: true,
                        key: true,
                        name: true,
                        icon: true,
                        color: true,
                        description: true,
                      },
                    },
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
              orderBy: { level: 'asc' },
            },
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    if (!workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace does not have an Activity Type Scheme configured' });
    }

    // Flatten all types from all levels
    const types = workspace.activityTypeScheme?.levels.flatMap(level =>
      level.assignments.map(a => a.type)
    ) || [];

    res.json(types);
  } catch (error) {
    console.error('Get activity type options error:', error);
    res.status(500).json({ error: 'Failed to fetch activity type options' });
  }
});

// Get screen fields for a specific activity type in workspace
router.get('/:id/screens/for-type/:activityTypeId', async (req: any, res) => {
  try {
    const { id, activityTypeId } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        screenSchemeId: true,
        screenScheme: {
          include: {
            assignments: {
              where: {
                activityTypeId,
              },
              include: {
                screen: {
                  include: {
                    fields: {
                      include: {
                        field: {
                          include: {
                            options: {
                              orderBy: { orderIndex: 'asc' },
                            },
                          },
                        },
                      },
                      orderBy: { orderIndex: 'asc' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    if (!workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace does not have a Screen Scheme configured' });
    }

    const assignment = workspace.screenScheme?.assignments[0];
    if (!assignment) {
      return res.status(404).json({ error: 'No screen configured for this activity type' });
    }

    res.json({
      screenId: assignment.screen.id,
      screenName: assignment.screen.name,
      fields: assignment.screen.fields,
    });
  } catch (error) {
    console.error('Get screen for type error:', error);
    res.status(500).json({ error: 'Failed to fetch screen fields' });
  }
});

// GET /api/workspaces/:id/parent-candidates - parent candidates for Create Activity (workspace + child type known)
router.get('/:id/parent-candidates', async (req: any, res) => {
  try {
    const { id: workspaceId } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }
    const childTypeId = typeof req.query.childTypeId === 'string' ? req.query.childTypeId : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const actorId = (req as any).user.userId as string;

    if (!childTypeId) {
      return res.status(400).json({ error: 'childTypeId is required' });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { activityTypeSchemeId: true },
    });
    if (!workspace?.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
    }

    const assignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: { schemeLevel: { schemeId: workspace.activityTypeSchemeId } },
      include: { schemeLevel: true },
    });
    const typeIdToLevel = new Map<string, number>();
    assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));
    const childLevel = typeIdToLevel.get(childTypeId);
    if (childLevel == null) {
      return res.status(400).json({ error: 'Unable to resolve activity type level for this workspace scheme' });
    }

    const parentLevel = childLevel + 1;
    const allowedParentTypeIds = assignments.filter((a) => a.schemeLevel.level === parentLevel).map((a) => a.typeId);
    if (allowedParentTypeIds.length === 0) return res.json({ items: [] });

    const textFilter =
      q.length > 0
        ? {
            OR: [
              { key: { startsWith: q, mode: 'insensitive' as const } },
              { key: { contains: q, mode: 'insensitive' as const } },
              { summary: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {};

    const baseWhere: any = {
      workspaceId,
      activityTypeId: { in: allowedParentTypeIds },
      ...textFilter,
    };

    const take = Number.isFinite(limit) ? Math.max(1, Math.min(20, limit)) : 8;

    const relevant = await prisma.activity.findMany({
      where: {
        ...baseWhere,
        OR: [{ creatorId: actorId }, { assigneeId: actorId }],
      },
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take,
    });

    const filler =
      relevant.length < take
        ? await prisma.activity.findMany({
            where: { ...baseWhere, id: { notIn: relevant.map((r) => r.id) } },
            select: {
              id: true,
              key: true,
              summary: true,
              updatedAt: true,
              activityType: { select: { key: true, name: true, icon: true, color: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: take - relevant.length,
          })
        : [];

    return res.json({ items: [...relevant, ...filler] });
  } catch (error) {
    console.error('Get workspace parent candidates error:', error);
    return res.status(500).json({ error: 'Failed to fetch parent candidates' });
  }
});

// Get workspace field scheme (for field customization)
router.get('/:id/field-scheme', async (req: any, res) => {
  try {
    const { id } = req.params;

    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id },
      select: {
        screenScheme: {
          select: {
            fieldScheme: {
              include: {
                fields: {
                  include: {
                    field: {
                      select: {
                        id: true,
                        key: true,
                        name: true,
                        type: true,
                        isSystem: true,
                      },
                    },
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!workspace?.screenScheme?.fieldScheme) {
      return res.status(404).json({ error: 'Field scheme not found for this workspace' });
    }

    const fields = workspace.screenScheme.fieldScheme.fields.map((sf: any) => ({
      id: sf.field.id,
      key: sf.field.key,
      name: sf.field.name,
      type: sf.field.type,
      isSystem: sf.field.isSystem,
    }));

    res.json({ fields });
  } catch (error) {
    console.error('Get field scheme error:', error);
    res.status(500).json({ error: 'Failed to fetch field scheme' });
  }
});

// Export activities to CSV
router.get('/:id/activities/export', async (req: any, res) => {
  try {
    const { id } = req.params;
    try {
      await assertWorkspaceReadable(req.user.userId, req.user.globalRole, id);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }
    const { format = 'csv', all = 'false' } = req.query;

    if (format !== 'csv') {
      return res.status(400).json({ error: 'Only CSV format is supported' });
    }

    const where: any = { workspaceId: id };
    const activities = await prisma.activity.findMany({
      where,
      include: {
        activityType: {
          select: {
            key: true,
            name: true,
          },
        },
        currentStatus: {
          select: {
            key: true,
            name: true,
          },
        },
        reporter: {
          select: {
            email: true,
            fullName: true,
          },
        },
        assignee: {
          select: {
            email: true,
            fullName: true,
          },
        },
      },
      orderBy: [
        { rank: 'asc' },
        { createdAt: 'desc' },
      ],
      ...(all === 'false' ? { take: 50 } : {}),
    });

    // Generate CSV
    const headers = ['Key', 'Summary', 'Type', 'Status', 'Reporter', 'Assignee', 'Updated'];
    const rows = activities.map((activity) => [
      activity.key,
      activity.summary,
      activity.activityType.name,
      activity.currentStatus.name,
      activity.reporter.fullName || activity.reporter.email,
      activity.assignee ? (activity.assignee.fullName || activity.assignee.email) : 'Unassigned',
      activity.updatedAt.toISOString(),
    ]);

    const csv = [
      headers.join(','),
      ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="activities-${id}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('Export activities error:', error);
    res.status(500).json({ error: 'Failed to export activities' });
  }
});

export default router;
