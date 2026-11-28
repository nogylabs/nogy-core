import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// GET /screen-schemes - List all schemes (public read)
router.get('/screen-schemes', authenticateToken, async (req, res) => {
  try {
    const schemes = await prisma.screenScheme.findMany({
      include: {
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        fieldScheme: {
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
            screen: {
              select: {
                id: true,
                name: true,
                screenType: true,
              },
            },
          },
        },
        _count: {
          select: {
            Workspace: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json(
      schemes.map((s) => ({
        ...s,
        usageCount: s._count?.Workspace || 0,
      }))
    );
  } catch (error) {
    console.error('Failed to fetch screen schemes:', error);
    res.status(500).json({ error: 'Failed to fetch screen schemes' });
  }
});

// GET /screen-schemes/:id - Get scheme details (public read)
router.get('/screen-schemes/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const scheme = await prisma.screenScheme.findUnique({
      where: { id },
      include: {
        activityTypeScheme: true,
        fieldScheme: true,
        assignments: {
          include: {
            activityType: true,
            screen: {
              include: {
                fields: {
                  include: {
                    field: true,
                  },
                  orderBy: { orderIndex: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!scheme) {
      return res.status(404).json({ error: 'Screen scheme not found' });
    }

    res.json(scheme);
  } catch (error) {
    console.error('Failed to fetch screen scheme:', error);
    res.status(500).json({ error: 'Failed to fetch screen scheme' });
  }
});

// GET /screens - List all screens (public read)
router.get('/screens', authenticateToken, async (req, res) => {
  try {
    const { screenType } = req.query;

    const where: any = {};
    if (screenType) where.screenType = screenType;

    const screens = await prisma.screen.findMany({
      where,
      include: {
        fields: {
          include: {
            field: true,
          },
          orderBy: { orderIndex: 'asc' },
        },
        _count: {
          select: {
            assignments: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    res.json(
      screens.map((s) => ({
        ...s,
        usageCount: s._count?.assignments || 0,
      }))
    );
  } catch (error) {
    console.error('Failed to fetch screens:', error);
    res.status(500).json({ error: 'Failed to fetch screens' });
  }
});

// GET /screens/:id - Get screen details (public read)
router.get('/screens/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const screen = await prisma.screen.findUnique({
      where: { id },
      include: {
        fields: {
          include: {
            field: true,
          },
          orderBy: { orderIndex: 'asc' },
        },
      },
    });

    if (!screen) {
      return res.status(404).json({ error: 'Screen not found' });
    }

    res.json(screen);
  } catch (error) {
    console.error('Failed to fetch screen:', error);
    res.status(500).json({ error: 'Failed to fetch screen' });
  }
});

export default router;
