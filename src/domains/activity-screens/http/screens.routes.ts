import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertCanMutateManual,
  rejectProtectedResourceMutation,
} from '../../workspaces/services/workspace-config-edit-authz.service.js';
import {
  ConfigurationSaveConflictError,
  ProtectedConfigurationError,
} from '../../workspaces/services/workspace-config-edit.errors.js';
import { saveScreenConfiguration } from '../services/screen-configuration-save.service.js';

const router = Router();

function sendConfigError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ error: err.message });
    return true;
  }
  if (err instanceof ProtectedConfigurationError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return true;
  }
  if (err instanceof ConfigurationSaveConflictError) {
    res.status(err.statusCode).json({ error: err.message });
    return true;
  }
  return false;
}

function actorFromReq(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

// GET /api/screens - List all screens
router.get('/', async (req, res) => {
  try {
    const { screenType } = req.query;

    const where: any = {};
    if (screenType) where.screenType = screenType;

    const screens = await prisma.screen.findMany({
      where,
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
            assignments: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json(screens);
  } catch (error) {
    console.error('Failed to fetch screens:', error);
    res.status(500).json({ error: 'Failed to fetch screens' });
  }
});

// GET /api/screens/:id - Get single screen
router.get('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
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

// POST /api/screens - Create screen
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, screenType, description } = req.body;

    if (!name || !screenType) {
      return res.status(400).json({ error: 'Name and screenType are required' });
    }

    // Get system fields
    const systemFields = await prisma.fieldDefinition.findMany({
      where: { isSystem: true },
    });

    // Create screen with auto-added system fields for STANDARD type
    const screen = await prisma.screen.create({
      data: {
        name,
        screenType,
        description,
        fields: screenType === 'STANDARD' ? {
          create: systemFields.map((field, index) => ({
            fieldId: field.id,
            orderIndex: index,
            required: field.key === 'SUMMARY', // Summary is always required
            isLocked: true, // System fields locked on STANDARD
          })),
        } : undefined,
      },
      include: {
        fields: {
          include: {
            field: true,
          },
          orderBy: { orderIndex: 'asc' },
        },
      },
    });

    res.status(201).json(screen);
  } catch (error: any) {
    console.error('Failed to create screen:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Screen with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create screen' });
    }
  }
});

// PUT /api/screens/:id - Update screen metadata
router.put('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    await assertCanMutateManual({
      kind: 'SCREEN',
      id,
      actor: actorFromReq(req),
      operation: 'UPDATE',
    });

    const existing = await prisma.screen.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Screen not found' });
    }

    const screen = await prisma.screen.update({
      where: { id },
      data: {
        name: name || existing.name,
        description: description !== undefined ? description : existing.description,
      },
    });

    res.json(screen);
  } catch (error: any) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update screen:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Screen with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to update screen' });
    }
  }
});

// PUT /api/screens/:id/fields - Replace screen fields
router.put('/:id/fields', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { fields, expectedUpdatedAt } = req.body;

    if (!Array.isArray(fields)) {
      return res.status(400).json({ error: 'Fields array is required' });
    }
    if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
      return res.status(400).json({ error: 'expectedUpdatedAt is required' });
    }

    const updated = await saveScreenConfiguration({
      id,
      fields,
      expectedUpdatedAt,
      actor: actorFromReq(req),
    });

    res.json(updated);
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update screen fields:', error);
    res.status(500).json({ error: 'Failed to update screen fields' });
  }
});

// PUT /api/screens/:id/field-configurations - Atomic metadata + fields + layout
router.put('/:id/field-configurations', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, fields, fieldConfigurations, expectedUpdatedAt } = req.body ?? {};

    if (!Array.isArray(fields)) {
      return res.status(400).json({ error: 'Fields array is required' });
    }
    if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
      return res.status(400).json({ error: 'expectedUpdatedAt is required' });
    }

    const updated = await saveScreenConfiguration({
      id,
      name,
      description,
      fields,
      fieldConfigurations,
      expectedUpdatedAt,
      actor: actorFromReq(req),
    });

    res.json(updated);
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to save screen field configurations:', error);
    res.status(500).json({ error: 'Failed to save screen field configurations' });
  }
});

// DELETE /api/screens/:id - Delete screen
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    await assertCanMutateManual({
      kind: 'SCREEN',
      id,
      actor: actorFromReq(req),
      operation: 'DELETE',
    });

    const screen = await prisma.screen.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            assignments: true,
          },
        },
      },
    });

    if (!screen) {
      return res.status(404).json({ error: 'Screen not found' });
    }

    if (screen._count.assignments > 0) {
      return res.status(400).json({
        error: `Cannot delete screen. It is used in ${screen._count.assignments} screen scheme(s).`,
      });
    }

    await prisma.screen.delete({
      where: { id },
    });

    res.status(204).send();
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to delete screen:', error);
    res.status(500).json({ error: 'Failed to delete screen' });
  }
});

// PUT /api/screens/:id/fields/:fieldId/layout-settings - Update layout settings for a screen field
router.put('/:id/fields/:fieldId/layout-settings', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id, fieldId } = req.params;

    await rejectProtectedResourceMutation('SCREEN', id);
    const { creationDefaultValue, creationRequiredTo, creationHideTo, viewHideTo, viewEditableBy } = req.body;

    // Verify screen field exists
    const screenField = await prisma.screenField.findFirst({
      where: {
        screenId: id,
        fieldId: fieldId,
      },
    });

    if (!screenField) {
      return res.status(404).json({ error: 'Screen field not found' });
    }

    // Upsert layout settings
    const layoutSettings = await prisma.screenFieldLayoutSettings.upsert({
      where: { screenFieldId: screenField.id },
      update: {
        creationDefaultValue,
        creationRequiredTo,
        creationHideTo,
        viewHideTo,
        viewEditableBy,
      },
      create: {
        screenFieldId: screenField.id,
        creationDefaultValue,
        creationRequiredTo,
        creationHideTo,
        viewHideTo,
        viewEditableBy,
      },
    });

    res.json(layoutSettings);
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update layout settings:', error);
    res.status(500).json({ error: 'Failed to update layout settings' });
  }
});

// GET /api/screens/:id/fields/:fieldId/layout-settings - Get layout settings for a screen field
router.get('/:id/fields/:fieldId/layout-settings', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id, fieldId } = req.params;

    // Find screen field
    const screenField = await prisma.screenField.findFirst({
      where: {
        screenId: id,
        fieldId: fieldId,
      },
      include: {
        layoutSettings: true,
      },
    });

    if (!screenField) {
      return res.status(404).json({ error: 'Screen field not found' });
    }

    res.json(screenField.layoutSettings || {
      creationDefaultValue: null,
      creationRequiredTo: 'None',
      creationHideTo: 'None',
      viewHideTo: 'None',
      viewEditableBy: 'All',
    });
  } catch (error) {
    console.error('Failed to get layout settings:', error);
    res.status(500).json({ error: 'Failed to get layout settings' });
  }
});

export default router;

