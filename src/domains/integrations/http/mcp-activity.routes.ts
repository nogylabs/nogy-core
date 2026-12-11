import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable, can } from '../../../platform/authz/workspace-authz.service.js';
import { assertActivityPermission } from '../../../platform/authz/activity-authz.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  mcpGetWorkspaceHierarchySchema,
  mcpGetWorkspaceSummary,
  mcpListWorkspaces,
} from '../../workspaces/services/mcp-workspace-context.service.js';
import {
  mcpArchiveActivity,
  mcpChangeActivityParent,
  mcpCreateActivity,
  mcpGetActivityChildren,
  mcpGetActivityParent,
  mcpListActivityTransitions,
  mcpListMoveDestinationStatuses,
  mcpListMoveTargetWorkspaces,
  mcpMoveActivitiesToWorkspace,
  mcpRestoreActivity,
  mcpTransitionActivity,
  mcpUpdateActivityDescription,
  mcpUpdateActivityFields,
  type McpServiceError,
} from '../../activities/services/mcp/activity-mcp.service.js';
import { createActivityComment, listActivityComments } from '../../activities/comments/index.js';
import { emitActivityCommented } from '../../notifications/activity-notification-emitters.js';
import {
  createWikiPageComment,
  listWikiPageComments,
} from '../../wiki/comments/wiki-page-comment.service.js';
import { assertWikiView } from '../../wiki/wiki-authz.js';
import {
  createOrReplace,
  deleteRelationship,
  listForActivitySource,
  RelationshipValidationError,
} from '../../relationships/entity-relationship.service.js';
import {
  mcpRelationTypeLabel,
  resolveMcpActivityActivityLink,
  resolveMcpActivityWikiLink,
} from './mcp-relation-types.js';
import { toCommentCompactSummary } from '../../../platform/mcp/serializers/comment-compact.serializer.js';
import { mcpErr, mcpOk } from './mcp-response.js';
import { envNogy } from '../../../platform/env/nogy-env.js';

const router = Router();

function actor(req: any) {
  return { userId: req.user.userId as string, globalRole: req.user.globalRole as string | undefined };
}

// NG-724-P14 — single write gate for all MCP mutations (activity + wiki + links + comments).
// Activity-specific gating (NOGY_MCP_ACTIVITY_WRITE_ENABLED) removed; authorization is
// NOGY_MCP_WRITE_ENABLED + PAT + workspace RBAC.
function requireWriteEnabled(): { ok: true } | { ok: false; status: number; message: string } {
  if (envNogy(process.env, 'MCP_WRITE_ENABLED') === 'true') return { ok: true };
  return { ok: false, status: 403, message: 'MCP write disabled' };
}

function sendServiceError(res: any, e: McpServiceError) {
  return res.status(e.status).json(mcpErr(e.code, e.message, e.details));
}

function clampLimit(raw: unknown, def: number, max: number): number {
  if (raw === undefined || raw === '') return def;
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(max, Math.floor(n));
}

router.get('/workspaces', authenticateToken, async (req, res) => {
  try {
    const items = await mcpListWorkspaces(actor(req));
    return res.json(mcpOk({ items }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listWorkspaces failed', { message: e?.message }));
  }
});

router.get('/workspaces/:workspaceId/summary', authenticateToken, async (req, res) => {
  try {
    const summary = await mcpGetWorkspaceSummary(req.params.workspaceId, actor(req));
    return res.json(mcpOk(summary));
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      const code = e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getWorkspaceSummary failed', { message: e?.message }));
  }
});

router.get('/workspaces/:workspaceId/hierarchy-schema', authenticateToken, async (req, res) => {
  try {
    const schema = await mcpGetWorkspaceHierarchySchema(req.params.workspaceId, actor(req));
    return res.json(mcpOk(schema));
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      const code = e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getWorkspaceHierarchySchema failed', { message: e?.message }));
  }
});

// NGDEV-373 — move destination statuses for activityTypeKey (static paths before /activities/:id)
router.get('/workspaces/:workspaceId/move-destination-statuses', authenticateToken, async (req, res) => {
  try {
    const activityTypeKey =
      typeof req.query.activityTypeKey === 'string' ? req.query.activityTypeKey.trim() : '';
    const result = await mcpListMoveDestinationStatuses({
      targetWorkspaceId: req.params.workspaceId,
      activityTypeKey,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res
      .status(500)
      .json(mcpErr('INTERNAL_ERROR', 'listMoveDestinationStatuses failed', { message: e?.message }));
  }
});

router.get('/activities/move-targets', authenticateToken, async (req, res) => {
  try {
    const result = await mcpListMoveTargetWorkspaces({ actor: actor(req) });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listMoveTargetWorkspaces failed', { message: e?.message }));
  }
});

router.post('/activities/move-to-workspace', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const body = (req.body || {}) as {
    activityIds?: unknown;
    targetWorkspaceId?: unknown;
    activityTypeKey?: unknown;
    statusKey?: unknown;
  };
  const activityIds = Array.isArray(body.activityIds)
    ? body.activityIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];

  try {
    const result = await mcpMoveActivitiesToWorkspace({
      activityIds,
      targetWorkspaceId: typeof body.targetWorkspaceId === 'string' ? body.targetWorkspaceId : '',
      activityTypeKey: typeof body.activityTypeKey === 'string' ? body.activityTypeKey : '',
      statusKey: typeof body.statusKey === 'string' ? body.statusKey : '',
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'moveActivitiesToWorkspace failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/children', authenticateToken, async (req, res) => {
  try {
    const result = await mcpGetActivityChildren({
      activityId: req.params.activityId,
      depth: clampLimit(req.query.depth, 1, 5),
      limit: clampLimit(req.query.limit, 50, 100),
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getActivityChildren failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/parent', authenticateToken, async (req, res) => {
  try {
    const result = await mcpGetActivityParent({
      activityId: req.params.activityId,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getActivityParent failed', { message: e?.message }));
  }
});

router.post('/activities', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const result = await mcpCreateActivity({
      workspaceId: req.body?.workspaceId,
      activityTypeKey: req.body?.activityTypeKey,
      summary: req.body?.summary,
      description: req.body?.description,
      parentId: req.body?.parentId,
      fields: req.body?.fields,
      externalSource: req.body?.externalSource,
      externalRequestId: req.body?.externalRequestId,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.status(result.idempotent ? 200 : 201).json(mcpOk({ ...result.data, idempotent: result.idempotent ?? false }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'createActivity failed', { message: e?.message }));
  }
});

router.patch('/activities/:activityId/description', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  if (!description.trim()) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'description is required'));

  try {
    const result = await mcpUpdateActivityDescription({
      activityId: req.params.activityId,
      description,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'updateActivityDescription failed', { message: e?.message }));
  }
});

router.patch('/activities/:activityId/fields', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const fields = req.body?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return res.status(422).json(mcpErr('VALIDATION_ERROR', 'fields object is required'));
  }

  try {
    const result = await mcpUpdateActivityFields({
      activityId: req.params.activityId,
      fields,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'updateActivityFields failed', { message: e?.message }));
  }
});

router.patch('/activities/:activityId/parent', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const newParentId = req.body?.newParentId === undefined ? undefined : req.body.newParentId;
    const result = await mcpChangeActivityParent({
      activityId: req.params.activityId,
      newParentId,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'changeActivityParent failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/transitions', authenticateToken, async (req, res) => {
  try {
    const result = await mcpListActivityTransitions({ activityId: req.params.activityId, actor: actor(req) });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listActivityTransitions failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/transitions', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const transitionKey = typeof req.body?.transitionKey === 'string' ? req.body.transitionKey.trim() : '';
  if (!transitionKey) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'transitionKey is required'));

  try {
    const result = await mcpTransitionActivity({
      activityId: req.params.activityId,
      transitionKey,
      actor: actor(req),
    });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'transitionActivity failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.activityId },
      select: { id: true, workspaceId: true, archivedAt: true },
    });
    if (!activity || activity.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Activity not found'));
    await assertWorkspaceReadable(a.userId, a.globalRole, activity.workspaceId);
    if (!(await can(a.userId, a.globalRole, activity.workspaceId, 'VIEW_ACTIVITIES'))) {
      return res.status(403).json(mcpErr('FORBIDDEN', 'Access denied'));
    }
    const page = await listActivityComments({
      activityId: activity.id,
      limit: clampLimit(req.query.limit, 20, 50),
    });
    return res.json(
      mcpOk({
        items: page.items.map((c) => toCommentCompactSummary(c)),
        nextCursor: page.nextCursor,
      }),
    );
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      return res.status(e.statusCode).json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listActivityComments failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/comments/last', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.activityId },
      select: { id: true, workspaceId: true, archivedAt: true },
    });
    if (!activity || activity.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Activity not found'));
    await assertWorkspaceReadable(a.userId, a.globalRole, activity.workspaceId);
    const page = await listActivityComments({ activityId: activity.id, limit: 1 });
    const comment = page.items[0] ? toCommentCompactSummary(page.items[0]) : null;
    return res.json(mcpOk({ comment }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getLastActivityComment failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/comments', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!body) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'body is required'));

  try {
    const a = actor(req);
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.activityId },
      select: { id: true, workspaceId: true, key: true, summary: true, reporterId: true, assigneeId: true, archivedAt: true },
    });
    if (!activity || activity.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Activity not found'));
    await assertWorkspaceReadable(a.userId, a.globalRole, activity.workspaceId);
    if (!(await can(a.userId, a.globalRole, activity.workspaceId, 'COMMENT'))) {
      return res.status(403).json(mcpErr('FORBIDDEN', 'Access denied'));
    }
    const created = await createActivityComment({ activityId: activity.id, authorId: a.userId, body });
    const preview = body.length > 280 ? `${body.slice(0, 277)}…` : body;
    await prisma.$transaction(async (tx) => {
      await emitActivityCommented(tx, {
        activityId: activity.id,
        workspaceId: activity.workspaceId,
        key: activity.key,
        summary: activity.summary,
        reporterId: activity.reporterId,
        assigneeId: activity.assigneeId,
        actorUserId: a.userId,
        commentPreview: preview,
      });
    });
    return res.status(201).json(mcpOk({ comment: toCommentCompactSummary(created) }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'addActivityComment failed', { message: e?.message }));
  }
});

router.get('/wiki/pages/:pageId/comments', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.pageId },
      select: { id: true, archivedAt: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page || page.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(a, page.wikiSpace.workspaceId);
    const result = await listWikiPageComments({
      wikiPageId: page.id,
      limit: clampLimit(req.query.limit, 20, 50),
    });
    return res.json(
      mcpOk({
        items: result.items.map((c) => toCommentCompactSummary(c)),
        nextCursor: result.nextCursor,
      }),
    );
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listWikiComments failed', { message: e?.message }));
  }
});

router.get('/wiki/pages/:pageId/comments/last', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.pageId },
      select: { id: true, archivedAt: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page || page.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(a, page.wikiSpace.workspaceId);
    const result = await listWikiPageComments({ wikiPageId: page.id, limit: 1 });
    const comment = result.items[0] ? toCommentCompactSummary(result.items[0]) : null;
    return res.json(mcpOk({ comment }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getLastWikiComment failed', { message: e?.message }));
  }
});

router.post('/wiki/pages/:pageId/comments', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!body) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'body is required'));

  try {
    const a = actor(req);
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.pageId },
      select: { id: true, archivedAt: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page || page.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(a, page.wikiSpace.workspaceId);
    const created = await createWikiPageComment({ wikiPageId: page.id, authorId: a.userId, body });
    return res.status(201).json(mcpOk({ comment: toCommentCompactSummary(created) }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'addWikiComment failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/links/activity', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const targetActivityId = typeof req.body?.targetActivityId === 'string' ? req.body.targetActivityId : '';
  const relationType = typeof req.body?.relationType === 'string' ? req.body.relationType : 'relates_to';
  if (!targetActivityId) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'targetActivityId is required'));

  try {
    const resolved = resolveMcpActivityActivityLink({
      sourceActivityId: req.params.activityId,
      targetActivityId,
      relationType,
    });
    const metadata =
      req.body?.metadata ??
      (Array.isArray(req.body?.required_status)
        ? { required_status: req.body.required_status }
        : undefined);
    const result = await createOrReplace({
      sourceType: 'ACTIVITY',
      sourceId: resolved.sourceActivityId,
      targetType: 'ACTIVITY',
      targetId: resolved.targetActivityId,
      relationshipType: resolved.relationshipType,
      createdByUserId: actor(req).userId,
      rejectDuplicateRelationshipType: true,
      metadata,
    });
    return res.status(201).json(
      mcpOk({
        relation: {
          relationId: result.relationship.id,
          direction: 'outbound',
          relationType: mcpRelationTypeLabel(result.relationship.relationshipType as any, false),
          sourceActivityId: result.relationship.sourceId,
          targetActivityId: result.relationship.targetId,
        },
      }),
    );
  } catch (e: any) {
    if (e instanceof RelationshipValidationError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 409 ? 'CONFLICT' : 'VALIDATION_ERROR';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'linkActivityToActivity failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/links/wiki', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : '';
  const relationType = typeof req.body?.relationType === 'string' ? req.body.relationType : 'documents';
  if (!pageId) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'pageId is required'));

  try {
    const a = actor(req);
    await assertActivityPermission(a, req.params.activityId, 'EDIT_ACTIVITIES');
    const page = await prisma.wikiPage.findUnique({
      where: { id: pageId },
      select: { id: true, wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page) return res.status(404).json(mcpErr('NOT_FOUND', 'Wiki page not found'));
    await assertWikiView(a, page.wikiSpace.workspaceId);

    const relationshipType = resolveMcpActivityWikiLink(relationType);
    const result = await createOrReplace({
      sourceType: 'ACTIVITY',
      sourceId: req.params.activityId,
      targetType: 'WIKI_PAGE',
      targetId: pageId,
      relationshipType,
      createdByUserId: a.userId,
      rejectDuplicateRelationshipType: true,
    });
    return res.status(201).json(
      mcpOk({
        relation: {
          relationId: result.relationship.id,
          direction: 'outbound',
          relationType: mcpRelationTypeLabel(relationshipType, false),
          activityId: result.relationship.sourceId,
          pageId: result.relationship.targetId,
        },
      }),
    );
  } catch (e: any) {
    if (e instanceof WorkspaceAuthzError) {
      return res.status(e.statusCode).json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message));
    }
    if (e instanceof RelationshipValidationError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 409 ? 'CONFLICT' : 'VALIDATION_ERROR';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'linkActivityToWikiPage failed', { message: e?.message }));
  }
});

router.get('/activities/:activityId/links', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.activityId },
      select: { id: true, workspaceId: true, archivedAt: true },
    });
    if (!activity || activity.archivedAt) return res.status(404).json(mcpErr('NOT_FOUND', 'Activity not found'));
    await assertWorkspaceReadable(a.userId, a.globalRole, activity.workspaceId);

    const categorized = await listForActivitySource({
      activityId: activity.id,
      userId: a.userId,
      globalRole: a.globalRole,
    });

    const targetTypeFilter =
      typeof req.query.targetType === 'string' ? req.query.targetType.trim().toLowerCase() : '';
    const relationTypeFilter =
      typeof req.query.relationType === 'string' ? req.query.relationType.trim().toLowerCase() : '';

    const items: Array<Record<string, unknown>> = [];
    for (const item of categorized.dependencies.blocks) {
      items.push({
        relationId: item.relationshipId,
        direction: 'outbound',
        relationType: 'blocks',
        targetType: item.type,
        targetId: item.id,
        title: item.title,
      });
    }
    for (const item of categorized.dependencies.blockedBy) {
      items.push({
        relationId: item.relationshipId,
        direction: 'inbound',
        relationType: 'blocked_by',
        targetType: item.type,
        targetId: item.id,
        title: item.title,
      });
    }
    for (const item of categorized.dependencies.relatesTo) {
      items.push({
        relationId: item.relationshipId,
        direction: 'outbound',
        relationType: 'relates_to',
        targetType: item.type,
        targetId: item.id,
        title: item.title,
      });
    }
    for (const item of [
      ...categorized.knowledge.specifications,
      ...categorized.knowledge.designs,
      ...categorized.knowledge.references,
    ]) {
      items.push({
        relationId: item.relationshipId,
        direction: 'outbound',
        relationType: 'documents',
        targetType: item.type,
        targetId: item.id,
        title: item.title,
      });
    }

    const normalizeTargetType = (raw: string): string => {
      if (raw === 'wiki' || raw === 'wiki_page') return 'WIKI_PAGE';
      if (raw === 'activity') return 'ACTIVITY';
      return raw.toUpperCase();
    };

    const filtered = items.filter((item) => {
      if (targetTypeFilter && String(item.targetType).toUpperCase() !== normalizeTargetType(targetTypeFilter)) {
        return false;
      }
      if (relationTypeFilter && String(item.relationType).toLowerCase() !== relationTypeFilter) {
        return false;
      }
      return true;
    });

    return res.json(mcpOk({ items: filtered }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listActivityLinks failed', { message: e?.message }));
  }
});

router.delete('/links/:relationId', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    await deleteRelationship({
      id: req.params.relationId,
      userId: actor(req).userId,
      globalRole: actor(req).globalRole,
    });
    return res.json(mcpOk({ success: true }));
  } catch (e: any) {
    if (e instanceof RelationshipValidationError) {
      return res.status(e.statusCode).json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR', e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'unlinkActivityRelation failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/archive', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const result = await mcpArchiveActivity({ activityId: req.params.activityId, actor: actor(req) });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'archiveActivity failed', { message: e?.message }));
  }
});

router.post('/activities/:activityId/restore', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const result = await mcpRestoreActivity({ activityId: req.params.activityId, actor: actor(req) });
    if (!result.ok) return sendServiceError(res, result);
    return res.json(mcpOk(result.data));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'restoreActivity failed', { message: e?.message }));
  }
});

export default router;
