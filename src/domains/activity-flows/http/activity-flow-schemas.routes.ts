import { workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  assertCanMutateManual,
  assertCanReadConfig,
} from '../../workspaces/services/workspace-config-edit-authz.service.js';
import { ProtectedConfigurationError } from '../../workspaces/services/workspace-config-edit.errors.js';
import {
  applyFlowStatusRemaps,
  previewFlowSchemaImpact,
  type FlowStatusRemapInput,
} from '../services/flow-schema-impact.service.js';

const router = Router();

function resolveWorkspaceId(req: any): string | undefined {
  const fromBody = req.body?.workspaceId;
  const fromQuery = req.query?.workspaceId;
  if (typeof fromBody === 'string' && fromBody) return fromBody;
  if (typeof fromQuery === 'string' && fromQuery) return fromQuery;
  return undefined;
}

function sendConfigAuthzError(res: any, err: unknown): boolean {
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

// GET /api/workspace-settings/activity-flow-schemas/:id/usage - usage in workspaces
router.get('/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const workspaces = await prisma.workspace.findMany({
      where: { activityFlowSchemaId: id },
      select: { id: true, name: true, slug: true, type: true },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });

    const total = await prisma.workspace.count({
      where: { activityFlowSchemaId: id },
    });

    res.json({ total, workspaces: workspaces.map((w) => ({ ...w, canonicalPath: workspaceScreenPath(w.slug) })) });
  } catch (error) {
    console.error('Get flow schema usage error:', error);
    res.status(500).json({ error: 'Failed to load usage' });
  }
});

// POST /api/workspace-settings/activity-flow-schemas/:id/impact-preview
router.post('/:id/impact-preview', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { assignments } = req.body as {
      assignments?: Array<{ activityTypeId: string; flowId: string }>;
    };

    if (!assignments || !Array.isArray(assignments)) {
      return res.status(400).json({ error: 'assignments array is required' });
    }

    await assertCanReadConfig({
      kind: 'ACTIVITY_FLOW_SCHEMA',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
    });

    const existing = await prisma.activityFlowSchema.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      return res.status(404).json({ error: 'Flow schema not found' });
    }

    const preview = await previewFlowSchemaImpact(id, assignments);
    res.json(preview);
  } catch (error) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Flow schema impact preview error:', error);
    res.status(500).json({ error: 'Failed to preview impact' });
  }
});

// GET /api/activity-flow-schemas - List all flow schemas
router.get('/', async (req, res) => {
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
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });

    res.json(schemas);
  } catch (error) {
    console.error('Failed to fetch flow schemas:', error);
    res.status(500).json({ error: 'Failed to fetch flow schemas' });
  }
});

// GET /api/activity-flow-schemas/:id - Get single flow schema with full details
router.get('/:id', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;

    await assertCanReadConfig({
      kind: 'ACTIVITY_FLOW_SCHEMA',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
    });

    const schema = await prisma.activityFlowSchema.findUnique({
      where: { id },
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
                currentDraftVersionId: true,
                updatedAt: true,
              },
            },
          },
          orderBy: {
            activityType: {
              name: 'asc',
            },
          },
        },
      },
    });

    if (!schema) {
      return res.status(404).json({ error: 'Flow schema not found' });
    }

    res.json(schema);
  } catch (error) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Failed to fetch flow schema:', error);
    res.status(500).json({ error: 'Failed to fetch flow schema' });
  }
});

// POST /api/activity-flow-schemas - Create new flow schema
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, description, activityTypeSchemeId, assignments } = req.body;

    if (!name || !activityTypeSchemeId || !assignments || !Array.isArray(assignments)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }

    // Validate that all assignments have required fields
    for (const assignment of assignments) {
      if (!assignment.activityTypeId || !assignment.flowId) {
        return res.status(400).json({ error: 'Each assignment must have activityTypeId and flowId' });
      }
    }

    // Create schema with assignments in a transaction
    const schema = await prisma.activityFlowSchema.create({
      data: {
        name,
        description: description ?? null,
        activityTypeSchemeId,
        assignments: {
          create: assignments.map((a: any) => ({
            activityTypeId: a.activityTypeId,
            flowId: a.flowId,
          })),
        },
      },
      include: {
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        assignments: {
          include: {
            activityType: true,
            flow: true,
          },
        },
      },
    });

    res.status(201).json(schema);
  } catch (error: any) {
    console.error('Failed to create flow schema:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Flow schema with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create flow schema' });
    }
  }
});

// PATCH /api/activity-flow-schemas/:id - Update flow schema
router.patch('/:id', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { name, description, activityTypeSchemeId, assignments, statusRemaps } = req.body as {
      name?: string;
      description?: string | null;
      activityTypeSchemeId?: string;
      assignments?: Array<{ activityTypeId: string; flowId: string }>;
      statusRemaps?: FlowStatusRemapInput[];
    };

    await assertCanMutateManual({
      kind: 'ACTIVITY_FLOW_SCHEMA',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    // Check if schema exists
    const existing = await prisma.activityFlowSchema.findUnique({
      where: { id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Flow schema not found' });
    }

    if (assignments && Array.isArray(assignments)) {
      const preview = await previewFlowSchemaImpact(id, assignments);
      if (preview.requiresRemap) {
        const remaps = statusRemaps || [];
        const covered = new Set(remaps.map((r) => `${r.activityTypeId}:${r.fromStatusId}`));
        const missing = preview.orphans.filter(
          (o) => !covered.has(`${o.activityTypeId}:${o.currentStatusId}`)
        );
        if (missing.length > 0) {
          return res.status(400).json({
            error: 'Status remaps required for orphaned activity statuses',
            orphans: missing,
          });
        }
      }
    }

    // Update schema and assignments in a transaction
    const schema = await prisma.$transaction(
      async (tx: any) => {
        if (statusRemaps?.length) {
          await applyFlowStatusRemaps(tx, id, statusRemaps, req.user?.userId || null);
        }

        // Delete old assignments
        await tx.activityFlowAssignment.deleteMany({
          where: { flowSchemaId: id },
        });

        // Update schema with new assignments
        return tx.activityFlowSchema.update({
          where: { id },
          data: {
            name: name || existing.name,
            description: description !== undefined ? description : existing.description,
            activityTypeSchemeId: activityTypeSchemeId || existing.activityTypeSchemeId,
            assignments: {
              create: assignments?.map((a: any) => ({
                activityTypeId: a.activityTypeId,
                flowId: a.flowId,
              })) || [],
            },
          },
          include: {
            activityTypeScheme: {
              select: {
                id: true,
                name: true,
              },
            },
            assignments: {
              include: {
                activityType: true,
                flow: true,
              },
            },
          },
        });
      },
      { timeout: 120_000, maxWait: 15_000 }
    );

    res.json(schema);
  } catch (error: any) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Failed to update flow schema:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Flow schema with this name already exists' });
    } else if (error.message?.includes('statusRemap')) {
      res.status(400).json({ error: error.message });
    } else {
      res.status(500).json({ error: 'Failed to update flow schema' });
    }
  }
});

// POST /api/activity-flow-schemas/:id/clone - Clone flow schema
router.post('/:id/clone', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Fetch original schema with assignments
    const original = await prisma.activityFlowSchema.findUnique({
      where: { id },
      include: {
        assignments: true,
      },
    });

    if (!original) {
      return res.status(404).json({ error: 'Flow schema not found' });
    }

    // Create cloned schema with "(copy)" suffix
    const clonedName = `${original.name} (copy)`;

    const cloned = await prisma.activityFlowSchema.create({
      data: {
        name: clonedName,
        activityTypeSchemeId: original.activityTypeSchemeId,
        assignments: {
          create: original.assignments.map((a: any) => ({
            activityTypeId: a.activityTypeId,
            flowId: a.flowId,
          })),
        },
      },
      include: {
        activityTypeScheme: {
          select: {
            id: true,
            name: true,
          },
        },
        assignments: {
          include: {
            activityType: true,
            flow: true,
          },
        },
      },
    });

    res.status(201).json(cloned);
  } catch (error: any) {
    console.error('Failed to clone flow schema:', error);
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'A flow schema with this name already exists' });
    } else {
      res.status(500).json({ error: 'Failed to clone flow schema' });
    }
  }
});

// DELETE /api/activity-flow-schemas/:id - Delete flow schema
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Check if schema is in use by any workspace
    const schema = await prisma.activityFlowSchema.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            workspaces: true,
          },
        },
      },
    });

    if (!schema) {
      return res.status(404).json({ error: 'Flow schema not found' });
    }

    if (schema._count.workspaces > 0) {
      return res.status(400).json({
        error: `Cannot delete flow schema. It is used by ${schema._count.workspaces} workspace(s).`,
      });
    }

    // Delete schema (assignments will cascade)
    await prisma.activityFlowSchema.delete({
      where: { id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Failed to delete flow schema:', error);
    res.status(500).json({ error: 'Failed to delete flow schema' });
  }
});

export default router;

