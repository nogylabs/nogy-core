import { Router } from 'express';
import type { RelationshipEndpointType, RelationshipType } from '@prisma/client';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { assertCan, can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createOrReplace,
  deleteRelationship,
  getRelationshipById,
  listBacklinksForTarget,
  listBlockEdgesForWorkspace,
  listForActivitySource,
  RelationshipValidationError,
  workspaceIdForRelationshipSource,
} from '../entity-relationship.service.js';
import { listImpactActivities } from '../impact-analysis.service.js';
import { getEntityRelationshipReferenceCount } from '../relationship-reference-count.service.js';

const router = Router();

function actor(req: any) {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function handleError(res: any, error: unknown) {
  if (error instanceof WorkspaceAuthzError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  if (error instanceof RelationshipValidationError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error('relationships route error:', error);
  return res.status(500).json({ error: 'Relationship request failed' });
}

async function assertActivityEdit(a: ReturnType<typeof actor>, activityId: string) {
  const row = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { workspaceId: true },
  });
  if (!row) throw new RelationshipValidationError('Activity not found', 404);
  await assertCan(a.userId, a.globalRole, row.workspaceId, 'EDIT_ACTIVITIES');
  return row.workspaceId;
}

async function assertActivityView(a: ReturnType<typeof actor>, activityId: string) {
  const row = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { workspaceId: true },
  });
  if (!row) throw new RelationshipValidationError('Activity not found', 404);
  const allowed = await can(a.userId, a.globalRole, row.workspaceId, 'VIEW_ACTIVITIES');
  if (!allowed) throw new WorkspaceAuthzError('Forbidden', 403);
  return row.workspaceId;
}

function parseEndpointType(raw: unknown): RelationshipEndpointType | null {
  if (raw === 'ACTIVITY' || raw === 'WIKI_PAGE' || raw === 'WHITEBOARD') return raw;
  return null;
}

router.get('/activities/:activityId/relationships', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    await assertActivityView(a, req.params.activityId);
    const data = await listForActivitySource({
      activityId: req.params.activityId,
      userId: a.userId,
      globalRole: a.globalRole,
    });
    return res.json(data);
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/activities/:activityId/relationships/impact', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    await assertActivityView(a, req.params.activityId);
    const data = await listImpactActivities({
      activityId: req.params.activityId,
      userId: a.userId,
      globalRole: a.globalRole,
    });
    return res.json(data);
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/wiki/pages/:pageId/relationships/backlinks', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.pageId },
      select: { wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page) return res.status(404).json({ error: 'Wiki page not found' });
    const allowed = await can(a.userId, a.globalRole, page.wikiSpace.workspaceId, 'VIEW_WIKI');
    if (!allowed) throw new WorkspaceAuthzError('Forbidden', 403);
    const items = await listBacklinksForTarget({
      targetType: 'WIKI_PAGE',
      targetId: req.params.pageId,
      userId: a.userId,
      globalRole: a.globalRole,
    });
    return res.json({ usedByActivities: items });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/whiteboards/:whiteboardId/relationships/backlinks', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const board = await prisma.whiteboard.findUnique({
      where: { id: req.params.whiteboardId },
      select: { workspaceId: true },
    });
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
    const allowed = await can(a.userId, a.globalRole, board.workspaceId, 'VIEW_WHITEBOARD');
    if (!allowed) throw new WorkspaceAuthzError('Forbidden', 403);
    const items = await listBacklinksForTarget({
      targetType: 'WHITEBOARD',
      targetId: req.params.whiteboardId,
      userId: a.userId,
      globalRole: a.globalRole,
    });
    return res.json({ referencedByActivities: items });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/entities/:type/:id/relationship-reference-count', authenticateToken, async (req, res) => {
  try {
    const endpointType = parseEndpointType(String(req.params.type).toUpperCase());
    if (!endpointType) return res.status(400).json({ error: 'Invalid entity type' });
    const counts = await getEntityRelationshipReferenceCount(endpointType, req.params.id);
    return res.json(counts);
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/workspaces/:workspaceId/block-edges', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const allowed = await can(a.userId, a.globalRole, req.params.workspaceId, 'VIEW_ACTIVITIES');
    if (!allowed) throw new WorkspaceAuthzError('Forbidden', 403);
    const blockEdges = await listBlockEdgesForWorkspace(req.params.workspaceId);
    return res.json({ blockEdges });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const body = req.body ?? {};
    const sourceType = parseEndpointType(body.sourceType);
    const targetType = parseEndpointType(body.targetType);
    const relationshipType = body.relationshipType as RelationshipType;
    if (!sourceType || !targetType || !relationshipType) {
      return res.status(400).json({ error: 'Invalid payload' });
    }
    if (sourceType !== 'ACTIVITY') {
      return res.status(400).json({ error: 'Source must be ACTIVITY' });
    }
    await assertActivityEdit(a, String(body.sourceId));
    const result = await createOrReplace({
      sourceType,
      sourceId: String(body.sourceId),
      targetType,
      targetId: String(body.targetId),
      relationshipType,
      createdByUserId: a.userId,
      metadata: body.metadata,
    });
    return res.status(201).json(result);
  } catch (error) {
    return handleError(res, error);
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const row = await getRelationshipById(req.params.id);
    if (!row) return res.status(404).json({ error: 'Relationship not found' });
    const wsId = await workspaceIdForRelationshipSource(row.sourceType, row.sourceId);
    if (!wsId) return res.status(404).json({ error: 'Source not found' });
    await assertCan(a.userId, a.globalRole, wsId, 'EDIT_ACTIVITIES');
    await deleteRelationship({ id: req.params.id, userId: a.userId, globalRole: a.globalRole });
    return res.status(204).send();
  } catch (error) {
    return handleError(res, error);
  }
});

export default router;
