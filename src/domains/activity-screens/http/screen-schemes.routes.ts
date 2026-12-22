import { workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertCanMutateManual,
  rejectProtectedScreenSchemeMutation,
} from '../../workspaces/services/workspace-config-edit-authz.service.js';
import { ProtectedConfigurationError } from '../../workspaces/services/workspace-config-edit.errors.js';

const router = Router();

function resolveWorkspaceId(req: any): string | undefined {
  const fromBody = req.body?.workspaceId;
  const fromQuery = req.query?.workspaceId;
  if (typeof fromBody === 'string' && fromBody) return fromBody;
  if (typeof fromQuery === 'string' && fromQuery) return fromQuery;
  return undefined;
}

function sendConfigError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ error: err.message });
    return true;
  }
  if (err instanceof ProtectedConfigurationError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return true;
  }
  return false;
}

// GET /api/workspace-settings/screen-schemes/:id/usage - usage in workspaces
router.get('/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const workspaces = await prisma.workspace.findMany({
      where: { screenSchemeId: id },
      select: { id: true, name: true, slug: true, type: true },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });

    const total = await prisma.workspace.count({
      where: { screenSchemeId: id },
    });

    res.json({ total, workspaces: workspaces.map((w) => ({ ...w, canonicalPath: workspaceScreenPath(w.slug) })) });
  } catch (error) {
    console.error('Get screen scheme usage error:', error);
    res.status(500).json({ error: 'Failed to load usage' });
  }
});

// NOTE: All GET operations moved to /api/workspace-settings/screen-schemes
// This router only handles write operations (POST, PUT, PATCH, DELETE)

// POST /api/screen-schemes - Create scheme
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, description, activityTypeSchemeId, fieldSchemeId } = req.body;

    if (!name || !activityTypeSchemeId || !fieldSchemeId) {
      return res.status(400).json({ 
        error: 'Name, activityTypeSchemeId, and fieldSchemeId are required',
      });
    }

    const scheme = await prisma.screenScheme.create({
      data: {
        name,
        description,
        activityTypeSchemeId,
        fieldSchemeId,
      },
      include: {
        activityTypeScheme: true,
        fieldScheme: true,
      },
    });

    res.status(201).json(scheme);
  } catch (error: any) {
    console.error('Failed to create screen scheme:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Screen scheme with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create screen scheme' });
    }
  }
});

// PUT /api/screen-schemes/:id - Update scheme metadata
router.put('/:id', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { name, description, activityTypeSchemeId, fieldSchemeId } = req.body;

    await assertCanMutateManual({
      kind: 'SCREEN_SCHEME',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    await rejectProtectedScreenSchemeMutation(id);

    const existing = await prisma.screenScheme.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Screen scheme not found' });
    }

    // If changing schemes, delete assignments
    if ((activityTypeSchemeId && activityTypeSchemeId !== existing.activityTypeSchemeId) ||
        (fieldSchemeId && fieldSchemeId !== existing.fieldSchemeId)) {
      await prisma.screenAssignment.deleteMany({
        where: { screenSchemeId: id },
      });
    }

    const scheme = await prisma.screenScheme.update({
      where: { id },
      data: {
        name: name || existing.name,
        description: description !== undefined ? description : existing.description,
        activityTypeSchemeId: activityTypeSchemeId || existing.activityTypeSchemeId,
        fieldSchemeId: fieldSchemeId || existing.fieldSchemeId,
      },
    });

    res.json(scheme);
  } catch (error: any) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update screen scheme:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Screen scheme with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to update screen scheme' });
    }
  }
});

// PUT /api/screen-schemes/:id/assignments - Update assignments
router.put('/:id/assignments', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { assignments } = req.body; // Array of { activityTypeId, screenId }

    await assertCanMutateManual({
      kind: 'SCREEN_SCHEME',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    await rejectProtectedScreenSchemeMutation(id);

    if (!Array.isArray(assignments)) {
      return res.status(400).json({ error: 'Assignments array is required' });
    }

    // Validate all screens are STANDARD type
    const screenIds = assignments.map((a: any) => a.screenId);
    const screens = await prisma.screen.findMany({
      where: { id: { in: screenIds } },
    });

    const invalidScreens = screens.filter(s => s.screenType !== 'STANDARD');
    if (invalidScreens.length > 0) {
      return res.status(400).json({
        error: 'Screen schemes can only use STANDARD screens',
      });
    }

    const scheme = await prisma.$transaction(async (tx: any) => {
      // Delete old assignments
      await tx.screenAssignment.deleteMany({
        where: { screenSchemeId: id },
      });

      // Create new assignments
      if (assignments.length > 0) {
        await tx.screenAssignment.createMany({
          data: assignments.map((a: any) => ({
            screenSchemeId: id,
            activityTypeId: a.activityTypeId,
            screenId: a.screenId,
          })),
        });
      }

      // Return updated scheme
      return tx.screenScheme.findUnique({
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
    });

    res.json(scheme);
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update assignments:', error);
    res.status(500).json({ error: 'Failed to update assignments' });
  }
});

// DELETE /api/screen-schemes/:id - Delete scheme
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    await rejectProtectedScreenSchemeMutation(id);

    const scheme = await prisma.screenScheme.findUnique({
      where: { id },
    });

    if (!scheme) {
      return res.status(404).json({ error: 'Screen scheme not found' });
    }

    // TODO: Check if used by any workspace (when workspace integration is ready)

    await prisma.screenScheme.delete({
      where: { id },
    });

    res.status(204).send();
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to delete screen scheme:', error);
    res.status(500).json({ error: 'Failed to delete screen scheme' });
  }
});

export default router;

