import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// GET /activity-flow-schemas - List all schemas (public read)
router.get('/activity-flow-schemas', authenticateToken, async (req, res) => {
  try {
    const schemas = await prisma.activityFlowSchema.findMany({
      include: {
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        assignments: {
          include: {
            activityType: {
              select: {
                id: true,
                key: true,
                name: true,
                icon: true,
                color: true,
              },
            },
            flow: {
              select: {
                id: true,
                name: true,
                latestPublishedVersionNumber: true,
              },
            },
          },
        },
        _count: {
          select: { workspaces: true },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });

    res.json(
      schemas.map((s) => ({
        ...s,
        usageCount: s._count?.workspaces || 0,
      }))
    );
  } catch (error) {
    console.error('Failed to fetch flow schemas:', error);
    res.status(500).json({ error: 'Failed to fetch flow schemas' });
  }
});

// GET /activity-statuses - List all statuses (public read)
router.get('/activity-statuses', authenticateToken, async (req, res) => {
  try {
    const statuses = await prisma.activityStatus.findMany({
      orderBy: { createdAt: 'asc' },
    });
    
    res.json(statuses);
  } catch (error) {
    console.error('Get statuses error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;
