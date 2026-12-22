import { workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertCanMutateManual,
} from '../../workspaces/services/workspace-config-edit-authz.service.js';
import {
  ConfigurationSaveConflictError,
  ProtectedConfigurationError,
} from '../../workspaces/services/workspace-config-edit.errors.js';
import { saveFieldSchemeConfiguration } from '../services/field-scheme-configuration-save.service.js';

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

    res.json({ total, workspaces: workspaces.map((w) => ({ ...w, canonicalPath: workspaceScreenPath(w.slug) })) });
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

    await assertCanMutateManual({
      kind: 'FIELD_SCHEME',
      id,
      actor: actorFromReq(req),
      operation: 'UPDATE',
    });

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
    if (sendConfigError(res, error)) return;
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
    const { fields, expectedUpdatedAt } = req.body;

    if (!Array.isArray(fields)) {
      return res.status(400).json({ error: 'Fields array is required' });
    }
    if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt) {
      return res.status(400).json({ error: 'expectedUpdatedAt is required' });
    }

    const scheme = await saveFieldSchemeConfiguration({
      id,
      fields,
      expectedUpdatedAt,
      actor: actorFromReq(req),
    });

    res.json(scheme);
  } catch (error) {
    if (sendConfigError(res, error)) return;
    console.error('Failed to update scheme fields:', error);
    res.status(500).json({ error: 'Failed to update scheme fields' });
  }
});

// DELETE /api/field-schemes/:id - Delete scheme
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    await assertCanMutateManual({
      kind: 'FIELD_SCHEME',
      id,
      actor: actorFromReq(req),
      operation: 'DELETE',
    });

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
    if (sendConfigError(res, error)) return;
    console.error('Failed to delete field scheme:', error);
    res.status(500).json({ error: 'Failed to delete field scheme' });
  }
});

export default router;

