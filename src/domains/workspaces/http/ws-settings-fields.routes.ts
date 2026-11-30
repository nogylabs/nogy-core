import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// GET /field-schemes - List all schemes (public read)
router.get('/field-schemes', authenticateToken, async (req, res) => {
  try {
    const schemes = await prisma.fieldScheme.findMany({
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
        _count: {
          select: {
            screenSchemes: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json(
      schemes.map((s) => ({
        ...s,
        usageCount: s._count?.screenSchemes || 0,
      }))
    );
  } catch (error) {
    console.error('Failed to fetch field schemes:', error);
    res.status(500).json({ error: 'Failed to fetch field schemes' });
  }
});

// GET /field-schemes/:id - Get scheme details (public read)
router.get('/field-schemes/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const scheme = await prisma.fieldScheme.findUnique({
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

    if (!scheme) {
      return res.status(404).json({ error: 'Field scheme not found' });
    }

    res.json(scheme);
  } catch (error) {
    console.error('Failed to fetch field scheme:', error);
    res.status(500).json({ error: 'Failed to fetch field scheme' });
  }
});

// GET /fields - List all fields (public read)
router.get('/fields', authenticateToken, async (req, res) => {
  try {
    const { type, isSystem, isActive } = req.query;

    const where: any = {};
    if (type) where.type = type;
    if (isSystem !== undefined) where.isSystem = isSystem === 'true';

    const fields = await prisma.fieldDefinition.findMany({
      where,
      include: {
        options: {
          orderBy: { orderIndex: 'asc' },
        },
        _count: {
          select: {
            values: true,
          },
        },
      },
      orderBy: [
        { isSystem: 'desc' },
        { name: 'asc' },
      ],
    });

    res.json(fields);
  } catch (error) {
    console.error('Failed to fetch fields:', error);
    res.status(500).json({ error: 'Failed to fetch fields' });
  }
});

// GET /fields/:id - Get field details (public read)
router.get('/fields/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const field = await prisma.fieldDefinition.findUnique({
      where: { id },
      include: {
        options: {
          orderBy: { orderIndex: 'asc' },
        },
      },
    });

    if (!field) {
      return res.status(404).json({ error: 'Field not found' });
    }

    res.json(field);
  } catch (error) {
    console.error('Failed to fetch field:', error);
    res.status(500).json({ error: 'Failed to fetch field' });
  }
});

export default router;
