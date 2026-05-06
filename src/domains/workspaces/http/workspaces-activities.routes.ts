import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// Get activities for a workspace (paginated) - all authenticated users
router.get('/:id/activities', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = '20', offset = '0' } = req.query;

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
router.get('/:id/activity-type-options', async (req, res) => {
  try {
    const { id } = req.params;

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
router.get('/:id/screens/for-type/:activityTypeId', async (req, res) => {
  try {
    const { id, activityTypeId } = req.params;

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

// Get workspace field scheme (for field customization)
router.get('/:id/field-scheme', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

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
router.get('/:id/activities/export', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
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
