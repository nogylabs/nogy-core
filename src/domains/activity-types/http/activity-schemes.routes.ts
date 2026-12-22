import { workspaceScreenPath } from '../../../platform/routing/canonical-path.js';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { cloneActivityTypeSchemeById } from '../services/clone-activity-type-scheme.service.js';
import {
  assertCanMutateManual,
  assertCanReadConfig,
} from '../../workspaces/services/workspace-config-edit-authz.service.js';
import { ProtectedConfigurationError } from '../../workspaces/services/workspace-config-edit.errors.js';
import {
  applyAddedTypeFlowAndScreenAssignments,
  applyTypeRemaps,
  applyTypeSchemeStatusRemaps,
  previewTypeSchemeFlowAssignmentImpact,
  previewTypeSchemeImpact,
  pruneRemovedTypeFlowAndScreenAssignments,
  resolveFlowAndScreenSchemeIdsForTypeScheme,
  type TypeRemapInput,
} from '../services/type-scheme-impact.service.js';
import {
  applyFlowStatusRemaps,
  type FlowStatusRemapInput,
} from '../../activity-flows/services/flow-schema-impact.service.js';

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
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  if (err instanceof ProtectedConfigurationError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.code,
      message: err.message,
    });
    return true;
  }
  return false;
}

// GET /api/workspace-settings/activity-schemes/:id/usage - usage in workspaces
router.get('/:id/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const workspaces = await prisma.workspace.findMany({
      where: { activityTypeSchemeId: id },
      select: { id: true, name: true, slug: true, type: true },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });

    const total = await prisma.workspace.count({
      where: { activityTypeSchemeId: id },
    });

    res.json({ total, workspaces: workspaces.map((w) => ({ ...w, canonicalPath: workspaceScreenPath(w.slug) })) });
  } catch (error) {
    console.error('Get activity type scheme usage error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /:id/impact-preview — type + status remaps needed for proposed levels
// Optional flowAssignments → also returns flowStatusOrphans (P12).
router.post('/:id/impact-preview', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const workspaceId = resolveWorkspaceId(req);
    const { levels, typeRemaps, flowAssignments } = req.body as {
      levels?: Array<{ level: number; typeIds: string[] }>;
      typeRemaps?: TypeRemapInput[];
      flowAssignments?: Array<{ activityTypeId: string; flowId: string }>;
    };
    if (!levels || !Array.isArray(levels)) {
      return res.status(400).json({ success: false, message: 'levels array is required' });
    }
    await assertCanReadConfig({
      kind: 'ACTIVITY_TYPE_SCHEME',
      id,
      workspaceId,
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
    });
    const existing = await prisma.activityTypeScheme.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Scheme not found' });
    }
    const preview = await previewTypeSchemeImpact(id, levels, typeRemaps);
    if (Array.isArray(flowAssignments) && flowAssignments.length > 0) {
      const flowImpact = await previewTypeSchemeFlowAssignmentImpact(id, flowAssignments, workspaceId);
      return res.json({
        ...preview,
        flowStatusOrphans: flowImpact.flowStatusOrphans,
        requiresFlowStatusRemap: flowImpact.requiresFlowStatusRemap,
        flowSchemaIds: flowImpact.flowSchemaIds,
      });
    }
    res.json(preview);
  } catch (error: any) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Type scheme impact preview error:', error);
    res.status(500).json({ success: false, message: error.message || 'Failed to preview impact' });
  }
});

// NOTE: All GET operations moved to /api/workspace-settings/activity-schemes
// This router only handles write operations (POST, PUT, PATCH, DELETE)

// Create scheme
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { name, description, maxLevels, isDefault } = req.body as {
      name?: string;
      description?: string;
      maxLevels?: number;
      isDefault?: boolean;
    };

    if (!name) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }

    const levels = maxLevels && maxLevels >= 1 && maxLevels <= 5 ? maxLevels : 4;

    const scheme = await prisma.activityTypeScheme.create({
      data: {
        name,
        description: description || null,
        maxLevels: levels,
        isDefault: isDefault || false,
      },
    });

    res.status(201).json({
      success: true,
      message: 'Scheme created',
      scheme,
    });
  } catch (error) {
    console.error('Create scheme error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update scheme
router.patch('/:id', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const { name, description, maxLevels, isDefault } = req.body;

    await assertCanMutateManual({
      kind: 'ACTIVITY_TYPE_SCHEME',
      id,
      workspaceId: resolveWorkspaceId(req),
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    const updateData: any = {};
    if (name) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (maxLevels !== undefined) {
      const levels = maxLevels >= 1 && maxLevels <= 5 ? maxLevels : 4;
      updateData.maxLevels = levels;
    }
    if (isDefault !== undefined) updateData.isDefault = isDefault;

    const scheme = await prisma.activityTypeScheme.update({
      where: { id },
      data: updateData,
    });

    res.json({
      success: true,
      message: 'Scheme updated',
      scheme,
    });
  } catch (error) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Update scheme error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update scheme levels and assignments (optional typeRemaps + statusRemaps)
router.put('/:id/levels', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const workspaceId = resolveWorkspaceId(req);
    const {
      levels,
      typeRemaps,
      statusRemaps,
      flowStatusRemaps,
      flowAssignments,
      screenAssignments,
    } = req.body as {
      levels?: Array<{
        level: number;
        typeIds: string[];
      }>;
      typeRemaps?: TypeRemapInput[];
      statusRemaps?: FlowStatusRemapInput[];
      /** Status remaps from flow-map impact (P12). */
      flowStatusRemaps?: FlowStatusRemapInput[];
      flowAssignments?: Array<{ activityTypeId: string; flowId: string }>;
      screenAssignments?: Array<{ activityTypeId: string; screenId: string }>;
    };

    if (!levels) {
      return res.status(400).json({ success: false, message: 'Levels array is required' });
    }

    await assertCanMutateManual({
      kind: 'ACTIVITY_TYPE_SCHEME',
      id,
      workspaceId,
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    const preview = await previewTypeSchemeImpact(id, levels, typeRemaps);
    if (preview.requiresTypeRemap) {
      const remaps = typeRemaps || [];
      const covered = new Set(remaps.map((r) => r.fromTypeId));
      const missing = preview.removedTypes.filter((t) => !covered.has(t.activityTypeId));
      if (missing.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Type remaps required for removed activity types with activities',
          removedTypes: missing,
        });
      }
    }

    // Re-preview status orphans with remaps applied conceptually
    if (typeRemaps?.length) {
      const withStatus = await previewTypeSchemeImpact(id, levels, typeRemaps);
      if (withStatus.requiresStatusRemap) {
        const remaps = statusRemaps || [];
        const covered = new Set(remaps.map((r) => `${r.activityTypeId}:${r.fromStatusId}`));
        const missing = withStatus.statusOrphans.filter(
          (o) => !covered.has(`${o.activityTypeId}:${o.currentStatusId}`)
        );
        if (missing.length > 0) {
          return res.status(400).json({
            success: false,
            message: 'Status remaps required for orphaned statuses after type change',
            orphans: missing,
          });
        }
      }
    }

    const actorId = req.user?.userId || null;
    const LEVELS_TX_MS = 120_000;

    await prisma.$transaction(
      async (tx: any) => {
        if (typeRemaps?.length) {
          await applyTypeRemaps(tx, id, typeRemaps, actorId);
        }
        if (statusRemaps?.length) {
          await applyTypeSchemeStatusRemaps(tx, id, statusRemaps, actorId);
        }

        await tx.activityTypeSchemeLevel.deleteMany({
          where: { schemeId: id },
        });

        for (const levelData of levels) {
          const schemeLevel = await tx.activityTypeSchemeLevel.create({
            data: {
              schemeId: id,
              level: levelData.level,
            },
          });

          for (let i = 0; i < levelData.typeIds.length; i++) {
            await tx.activityTypeSchemeAssignment.create({
              data: {
                schemeLevelId: schemeLevel.id,
                typeId: levelData.typeIds[i],
                orderIndex: i,
              },
            });
          }
        }

        const keptTypeIds = levels.flatMap((l) => l.typeIds || []);
        await pruneRemovedTypeFlowAndScreenAssignments(tx, id, keptTypeIds, workspaceId);

        await applyAddedTypeFlowAndScreenAssignments(tx, id, {
          workspaceId,
          flowAssignments,
          screenAssignments,
        });

        if (flowStatusRemaps?.length && flowAssignments?.length) {
          const { flowSchemaIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
            tx,
            id,
            workspaceId
          );
          for (const flowSchemaId of flowSchemaIds) {
            await applyFlowStatusRemaps(tx, flowSchemaId, flowStatusRemaps, actorId);
          }
        }
      },
      { timeout: LEVELS_TX_MS, maxWait: 15_000 }
    );

    res.json({
      success: true,
      message: 'Scheme levels updated',
    });
  } catch (error: any) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Update scheme levels error:', error);
    if (error.message?.includes('typeRemap') || error.message?.includes('statusRemap')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/**
 * POST /:id/remap-batch — apply up to batchSize type/status/flow-status remaps (P22).
 * Client loops until remaining counts are 0, then PUT levels without large remaps.
 */
router.post('/:id/remap-batch', authenticateToken, async (req: any, res) => {
  try {
    const { id } = req.params;
    const workspaceId = resolveWorkspaceId(req);
    const {
      typeRemaps,
      statusRemaps,
      flowStatusRemaps,
      batchSize: rawBatch,
    } = req.body as {
      typeRemaps?: TypeRemapInput[];
      statusRemaps?: FlowStatusRemapInput[];
      flowStatusRemaps?: FlowStatusRemapInput[];
      batchSize?: number;
    };

    const batchSize =
      typeof rawBatch === 'number' && rawBatch > 0 ? Math.min(Math.floor(rawBatch), 500) : 200;

    await assertCanMutateManual({
      kind: 'ACTIVITY_TYPE_SCHEME',
      id,
      workspaceId,
      actor: { userId: req.user.userId, globalRole: req.user.globalRole },
      operation: 'UPDATE',
    });

    const actorId = req.user?.userId || null;
    const BATCH_TX_MS = 60_000;

    const result = await prisma.$transaction(
      async (tx: any) => {
        let budget = batchSize;
        let typeRemapped = 0;
        let statusRemapped = 0;
        let flowStatusRemapped = 0;

        if (typeRemaps?.length) {
          const r = await applyTypeRemaps(tx, id, typeRemaps, actorId, { batchSize: budget });
          typeRemapped = r.updated;
          budget = Math.max(0, budget - r.updated);
        }

        if (statusRemaps?.length) {
          const r = await applyTypeSchemeStatusRemaps(tx, id, statusRemaps, actorId, {
            batchSize: budget,
          });
          statusRemapped = r.updated;
          budget = Math.max(0, budget - r.updated);
        }

        if (flowStatusRemaps?.length) {
          const { flowSchemaIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
            tx,
            id,
            workspaceId
          );
          for (const flowSchemaId of flowSchemaIds) {
            if (budget <= 0) break;
            const r = await applyFlowStatusRemaps(tx, flowSchemaId, flowStatusRemaps, actorId, {
              batchSize: budget,
            });
            flowStatusRemapped += r.updated;
            budget = Math.max(0, budget - r.updated);
          }
        }

        const typeRemaining = typeRemaps?.length
          ? (await applyTypeRemaps(tx, id, typeRemaps, actorId, { batchSize: 0 })).remaining
          : 0;
        const statusRemaining = statusRemaps?.length
          ? (
              await applyTypeSchemeStatusRemaps(tx, id, statusRemaps, actorId, {
                batchSize: 0,
              })
            ).remaining
          : 0;

        let flowStatusRemaining = 0;
        if (flowStatusRemaps?.length) {
          const { flowSchemaIds } = await resolveFlowAndScreenSchemeIdsForTypeScheme(
            tx,
            id,
            workspaceId
          );
          for (const flowSchemaId of flowSchemaIds) {
            flowStatusRemaining += (
              await applyFlowStatusRemaps(tx, flowSchemaId, flowStatusRemaps, actorId, {
                batchSize: 0,
              })
            ).remaining;
          }
        }

        const remapped = typeRemapped + statusRemapped + flowStatusRemapped;
        const remaining = typeRemaining + statusRemaining + flowStatusRemaining;

        return {
          typeRemapped,
          statusRemapped,
          flowStatusRemapped,
          typeRemaining,
          statusRemaining,
          flowStatusRemaining,
          remapped,
          remaining,
          done: remaining === 0,
        };
      },
      { timeout: BATCH_TX_MS, maxWait: 15_000 }
    );

    res.json({ success: true, batchSize, ...result });
  } catch (error: any) {
    if (sendConfigAuthzError(res, error)) return;
    console.error('Remap batch error:', error);
    if (error.message?.includes('typeRemap') || error.message?.includes('statusRemap')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /:id/clone — duplicate scheme levels + type assignments
router.post('/:id/clone', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const cloned = await cloneActivityTypeSchemeById(id);
    res.status(201).json({ success: true, id: cloned.id, name: cloned.name });
  } catch (error: any) {
    console.error('Clone activity type scheme error:', error);
    if (error.message === 'Activity type scheme not found') {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.code === 'P2002') {
      return res.status(400).json({ success: false, message: 'A scheme with this name already exists' });
    }
    res.status(500).json({ success: false, message: 'Failed to clone activity type scheme' });
  }
});

// Delete scheme
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Check if scheme is assigned to any workspaces
    const workspaceCount = await prisma.workspace.count({
      where: { activityTypeSchemeId: id },
    });

    if (workspaceCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete scheme - it's assigned to ${workspaceCount} workspace(s)`,
      });
    }

    await prisma.activityTypeScheme.delete({
      where: { id },
    });

    res.json({
      success: true,
      message: 'Scheme deleted',
    });
  } catch (error) {
    console.error('Delete scheme error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;

