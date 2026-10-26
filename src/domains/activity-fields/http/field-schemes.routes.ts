import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';

const router = Router();

// GET /api/workspace-settings/field-schemes/:id/usage - usage in workspaces (via screen schemes)
router.get('/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const screenSchemes = await prisma.screenScheme.findMany({
      where: { fieldSchemeId: id },
      select: { id: true },
    });

    const screenSchemeIds = screenSchemes.map((s) => s.id);

    const workspaces =
      screenSchemeIds.length === 0
        ? []
        : await prisma.workspace.findMany({
            where: { screenSchemeId: { in: screenSchemeIds } },
            select: { id: true, name: true, slug: true, type: true },
            orderBy: { updatedAt: 'desc' },
            take: 25,
          });

    const total =
      screenSchemeIds.length === 0
        ? 0
        : await prisma.workspace.count({
            where: { screenSchemeId: { in: screenSchemeIds } },
          });

    res.json({ total, workspaces });
  } catch (error) {
    console.error('Get field scheme usage error:', error);
    res.status(500).json({ error: 'Failed to load usage' });
  }
});

// NOTE: All GET operations moved to /api/workspace-settings/field-schemes
// This router only handles write operations (POST, PUT, PATCH, DELETE)

// POST /api/field-schemes - Create field scheme
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Name is required' });
    }

    const scheme = await prisma.fieldScheme.create({
      data: {
        name,
        description,
      },
    });

    res.status(201).json(scheme);
  } catch (error: any) {
    console.error('Failed to create field scheme:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Field scheme with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create field scheme' });
    }
  }
});

// PUT /api/field-schemes/:id - Update scheme metadata
router.put('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const existing = await prisma.fieldScheme.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Field scheme not found' });
    }

    const scheme = await prisma.fieldScheme.update({
      where: { id },
      data: {
        name: name || existing.name,
        description: description !== undefined ? description : existing.description,
      },
    });

    res.json(scheme);
  } catch (error: any) {
    console.error('Failed to update field scheme:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Field scheme with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to update field scheme' });
    }
  }
});

// PUT /api/field-schemes/:id/fields - Replace scheme fields
router.put('/:id/fields', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { fields } = req.body; // Array of { fieldId, required, hidden, orderIndex }

    if (!Array.isArray(fields)) {
      return res.status(400).json({ error: 'Fields array is required' });
    }

    const systemFields = await prisma.fieldDefinition.findMany({
      where: { isSystem: true },
      select: { id: true, key: true },
    });

    const providedFieldIds = new Set(fields.map((f: any) => f.fieldId));
    const missingSystemFields = systemFields.filter((field) => !providedFieldIds.has(field.id));
    const fieldsToSave = [
      ...fields,
      ...missingSystemFields.map((field, index) => ({
        fieldId: field.id,
        required: field.key === 'SUMMARY',
        hidden: false,
        orderIndex: fields.length + index,
      })),
    ];

    // Update scheme fields in transaction
    const scheme = await prisma.$transaction(async (tx: any) => {
      // Delete old field assignments
      await tx.fieldSchemeField.deleteMany({
        where: { fieldSchemeId: id },
      });

      // Create new assignments
      await tx.fieldSchemeField.createMany({
        data: fieldsToSave.map((f: any) => ({
          fieldSchemeId: id,
          fieldId: f.fieldId,
          required: f.required || false,
          hidden: f.hidden || false,
          orderIndex: f.orderIndex || 0,
        })),
      });

      // Return updated scheme
      return tx.fieldScheme.findUnique({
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
    });

    res.json(scheme);
  } catch (error) {
    console.error('Failed to update scheme fields:', error);
    res.status(500).json({ error: 'Failed to update scheme fields' });
  }
});

// DELETE /api/field-schemes/:id - Delete scheme
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const scheme = await prisma.fieldScheme.findUnique({
      where: { id },
      include: {
        screenSchemes: true,
      },
    });

    if (!scheme) {
      return res.status(404).json({ error: 'Field scheme not found' });
    }

    const isUsed = scheme.screenSchemes.length > 0;

    if (isUsed) {
      return res.status(400).json({
        error: `Cannot delete field scheme. It is used in ${scheme.screenSchemes.length} screen scheme(s).`,
      });
    }

    await prisma.fieldScheme.delete({
      where: { id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Failed to delete field scheme:', error);
    res.status(500).json({ error: 'Failed to delete field scheme' });
  }
});

export default router;

