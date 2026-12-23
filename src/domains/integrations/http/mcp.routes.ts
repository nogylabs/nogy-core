import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { runGlobalSearch } from '../../search/services/global-search.service.js';
import { stripPlainTextForSearch } from '../../search/shared/strip-plain-text-for-search.js';
import {
  createWikiPage,
  getWikiPageById,
  getWikiPageChildren,
  getWikiPageParent,
  getWorkspaceIdForPage,
  updateWikiPage,
  WikiValidationError,
  WikiVersionConflictError,
} from '../../wiki/services/wiki-page.service.js';
import { emitPlatformWikipageCreated } from '../../../platform/events/platform-product-event-emitters.js';
import { assertWikiEdit, assertWikiManage, assertWikiView } from '../../wiki/wiki-authz.js';
import {
  deleteWikiAttachmentMcp,
  listWikiPageAttachments,
  replaceWikiAttachmentContent,
  uploadWikiPageAttachment,
} from '../../wiki/services/wiki-attachment.service.js';
import { buildSuggestedMarkupForAttachment } from '../../wiki/utils/wiki-image-figure-markup.js';
import {
  decodeMcpBase64Upload,
  parseMcpReplaceBody,
  parseMcpUploadBody,
} from './mcp-wiki-attachment.schemas.js';
import { updateActivityFieldsShared } from '../../activities/services/update-activity-fields.shared.js';
import {
  ActivitySearchValidationError,
  mcpSearchActivities,
} from '../../activities/services/mcp/activity-search.service.js';
import { getActivityCatalog } from '../../activities/services/mcp/activity-catalog.service.js';
import { getActivitySearchSchema } from '../../activities/services/mcp/activity-search-schema.service.js';
import { mcpStoredFieldValueSelect, toMcpActivityFieldValue } from '../../activities/services/mcp/mcp-field-value.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertActivityPermission, assertWorkspacePermission } from '../../../platform/authz/activity-authz.js';
import { mcpErr, mcpOk } from './mcp-response.js';
import mcpActivityRouter from './mcp-activity.routes.js';
import { envNogy } from '../../../platform/env/nogy-env.js';

const router = Router();

function requireCoreEnabled(): { ok: true } | { ok: false; status: number; message: string } {
  if (process.env.MCP_CORE_ROUTES_ENABLED === 'true') return { ok: true };
  return { ok: false, status: 404, message: 'MCP routes disabled' };
}

// NG-724-P14 — single write gate for all MCP mutations (activity + wiki). Activity-specific
// gating (NOGY_MCP_ACTIVITY_WRITE_ENABLED) removed; authorization is NOGY_MCP_WRITE_ENABLED
// + PAT + workspace RBAC.
function requireWriteEnabled(): { ok: true } | { ok: false; status: number; message: string } {
  if (envNogy(process.env, 'MCP_WRITE_ENABLED') === 'true') return { ok: true };
  return { ok: false, status: 403, message: 'MCP write disabled' };
}

function clampLimit(raw: unknown): number {
  const def = 20;
  const max = 50;
  if (raw === undefined || raw === '') return def;
  const n = typeof raw === 'string' ? parseInt(raw, 10) : Number(raw);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(max, Math.floor(n));
}

function actor(req: any) {
  return { userId: req.user.userId as string, globalRole: req.user.globalRole as string | undefined };
}

router.use((req, res, next) => {
  const enabled = requireCoreEnabled();
  if (!enabled.ok) return res.status(enabled.status).json(mcpErr('NOT_FOUND', enabled.message));
  next();
});

router.get('/session/validate', authenticateToken, (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.sendStatus((req as any).authMethod === 'pat' ? 204 : 401);
});

router.use(mcpActivityRouter);

// Gate 1: searchEverything
router.get('/search', authenticateToken, async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'q must be at least 2 characters'));

    const limit = clampLimit(req.query.limit);
    const a = actor(req);

    // Reuse NG-605 global search engines.
    const result = await runGlobalSearch({ userId: a.userId, globalRole: a.globalRole, q });
    const hits = [
      ...result.activities.map((h) => ({
        entityType: 'activity' as const,
        entityId: h.id,
        title: h.summary,
        summary: h.snippet ?? '',
        urlPath: `/workspaces/${h.workspace.slug}`, // stable minimum; UI deep-link may vary
      })),
      ...result.wikiPages.map((h) => ({
        entityType: 'wiki' as const,
        entityId: h.pageId,
        title: h.title,
        summary: h.snippet ?? '',
        // Canonical UI path (NG-749-P0 / NGB-099) — not /wiki/pages/ (REST API shape)
        urlPath: `/workspaces/${h.workspace.id}/wiki/${h.pageId}`,
      })),
    ]
      .map((h) => ({ ...h, summary: stripPlainTextForSearch(h.summary || '').slice(0, 800) }))
      .slice(0, limit);

    return res.json(mcpOk({ hits }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'searchEverything failed', { message: e?.message }));
  }
});

// Gate 1: getWikiPage
router.get('/wiki/pages/:pageId', authenticateToken, async (req, res) => {
  try {
    const page = await getWikiPageById(req.params.pageId);
    if (!page) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(actor(req), page.workspaceId);
    return res.json(mcpOk({ page }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getWikiPage failed', { message: e?.message }));
  }
});

router.get('/wiki/pages/:pageId/parent', authenticateToken, async (req, res) => {
  try {
    const page = await getWikiPageById(req.params.pageId);
    if (!page) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(actor(req), page.workspaceId);
    const parent = await getWikiPageParent(req.params.pageId);
    return res.json(mcpOk({ parent }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getWikiPageParent failed', { message: e?.message }));
  }
});

router.get('/wiki/pages/:pageId/children', authenticateToken, async (req, res) => {
  try {
    const page = await getWikiPageById(req.params.pageId);
    if (!page) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    await assertWikiView(actor(req), page.workspaceId);
    const items = await getWikiPageChildren(req.params.pageId);
    return res.json(mcpOk({ items }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getWikiPageChildren failed', { message: e?.message }));
  }
});

// Gate 2: createWikiPage
router.post('/wiki/pages', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
    if (!workspaceId) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'workspaceId is required'));

    const title = typeof req.body?.title === 'string' ? req.body.title : '';
    if (!title.trim()) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'title is required'));

    const body = typeof req.body?.body === 'string' ? req.body.body : '';
    const parentId =
      typeof req.body?.parentId === 'string' && req.body.parentId.trim()
        ? req.body.parentId.trim()
        : undefined;

    const externalSource =
      typeof req.body?.externalSource === 'string' && req.body.externalSource.trim()
        ? req.body.externalSource.trim()
        : undefined;
    const externalRequestId =
      typeof req.body?.externalRequestId === 'string' && req.body.externalRequestId.trim()
        ? req.body.externalRequestId.trim()
        : undefined;

    const a = actor(req);
    await assertWikiEdit(a, workspaceId);

    const { page, idempotent } = await createWikiPage({
      workspaceId,
      userId: a.userId,
      parentPageId: parentId ?? null,
      title,
      contentMarkdown: body,
      externalSource,
      externalRequestId,
    });

    if (!idempotent) {
      await prisma.$transaction((tx) =>
        emitPlatformWikipageCreated(tx, {
          pageId: page.id,
          workspaceId,
          actorUserId: a.userId,
        }),
      );
    }

    return res.status(idempotent ? 200 : 201).json(mcpOk({ page, idempotent }));
  } catch (e: any) {
    if (e instanceof WikiValidationError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'createWikiPage failed', { message: e?.message }));
  }
});

// NGDEV-362-P4 / Phase 3: renameWikiPage (title only; lastKnownVersionNumber required)
router.post('/wiki/pages/:pageId/rename', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.pageId);
    if (!workspaceId) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));

    const a = actor(req);
    await assertWikiEdit(a, workspaceId);

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'title is required'));

    const lastKnownVersionNumber = Number(req.body?.lastKnownVersionNumber);
    if (!Number.isInteger(lastKnownVersionNumber) || lastKnownVersionNumber < 1) {
      return res
        .status(422)
        .json(mcpErr('VALIDATION_ERROR', 'lastKnownVersionNumber must be a positive integer'));
    }

    const page = await updateWikiPage({
      pageId: req.params.pageId,
      userId: a.userId,
      lastKnownVersionNumber,
      title,
      allowReparent: false,
    });

    return res.json(mcpOk({ page }));
  } catch (e: any) {
    if (e instanceof WikiVersionConflictError || e?.statusCode === 409) {
      return res.status(409).json(mcpErr('CONFLICT', e.message || 'Conflict'));
    }
    if (e instanceof WikiValidationError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'renameWikiPage failed', { message: e?.message }));
  }
});

// Gate 2: updateWikiPage full-body replace with optional optimistic concurrency
router.put('/wiki/pages/:pageId', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.pageId);
    if (!workspaceId) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));

    const a = actor(req);
    await assertWikiEdit(a, workspaceId);

    const body = typeof req.body?.body === 'string' ? req.body.body : '';
    if (!body) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'body is required'));

    const expectedUpdatedAt =
      typeof req.body?.expectedUpdatedAt === 'string' ? req.body.expectedUpdatedAt : undefined;

    const existing = await getWikiPageById(req.params.pageId);
    if (!existing) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    if (expectedUpdatedAt) {
      const expected = Date.parse(expectedUpdatedAt);
      const updatedAtMs = Date.parse((existing as any).updatedAt);
      if (Number.isFinite(expected) && Number.isFinite(updatedAtMs) && updatedAtMs > expected) {
        return res.status(409).json(mcpErr('CONFLICT', 'Wiki page was updated after expectedUpdatedAt'));
      }
    }

    // Reuse the same wiki update service + versioning (use current version number as last-known).
    const page = await updateWikiPage({
      pageId: req.params.pageId,
      userId: a.userId,
      lastKnownVersionNumber: existing.versionNumber,
      contentMarkdown: body,
    } as any);

    return res.json(mcpOk({ page }));
  } catch (e: any) {
    // wiki-page.service already uses 409 for version conflict; map to MCP contract.
    if (e?.statusCode === 409) {
      return res.status(409).json(mcpErr('CONFLICT', e.message || 'Conflict'));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'updateWikiPage failed', { message: e?.message }));
  }
});

// Gate 2: changeWikiPageParent (reparent; preserves children, attachments, history)
router.patch('/wiki/pages/:pageId/parent', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const pageId = req.params.pageId;
    const workspaceId = await getWorkspaceIdForPage(pageId);
    if (!workspaceId) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));

    const a = actor(req);
    await assertWikiManage(a, workspaceId);

    const newParentId =
      typeof req.body?.newParentId === 'string' && req.body.newParentId.trim()
        ? req.body.newParentId.trim()
        : null;

    const existing = await getWikiPageById(pageId);
    if (!existing) return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));

    let page = await updateWikiPage({
      pageId,
      userId: a.userId,
      lastKnownVersionNumber: existing.versionNumber,
      parentPageId: newParentId,
      allowReparent: true,
    });

    const position = req.body?.position;
    if (typeof position === 'number' && Number.isFinite(position)) {
      await prisma.wikiPage.update({
        where: { id: pageId },
        data: { sortOrder: Math.floor(position) },
      });
      const refreshed = await getWikiPageById(pageId);
      if (refreshed) page = refreshed;
    }

    return res.json(mcpOk({ page }));
  } catch (e: any) {
    if (e instanceof WikiValidationError) {
      const code =
        e.statusCode === 404 ? 'NOT_FOUND' : e.statusCode === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR';
      return res.status(e.statusCode).json(mcpErr(code, e.message));
    }
    if (e?.statusCode === 409) {
      return res.status(409).json(mcpErr('CONFLICT', e.message || 'Conflict'));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'changeWikiPageParent failed', { message: e?.message }));
  }
});

// Gate 2: listWikiPageAttachments
router.get('/wiki/pages/:pageId/attachments', authenticateToken, async (req, res) => {
  try {
    const items = await listWikiPageAttachments({
      wikiPageId: req.params.pageId,
      actor: actor(req),
    });
    if (items === null) {
      return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    }
    return res.json(mcpOk({ items }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listWikiPageAttachments failed', { message: e?.message }));
  }
});

// Gate 2: uploadWikiAttachment (base64 JSON)
router.post('/wiki/pages/:pageId/attachments', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const parsed = parseMcpUploadBody({ ...req.body, pageId: req.params.pageId });
    if (parsed.error) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', parsed.error));
    }

    const decoded = decodeMcpBase64Upload(parsed.contentBase64!);
    if (!decoded.ok) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', decoded.message));
    }

    const created = await uploadWikiPageAttachment({
      wikiPageId: parsed.pageId!,
      actor: actor(req),
      buffer: decoded.buffer,
      originalFileName: parsed.fileName!,
      mimeType: parsed.mimeType!,
    });

    if (!created) {
      return res.status(404).json(mcpErr('NOT_FOUND', 'Page not found'));
    }

    const markup = buildSuggestedMarkupForAttachment({
      attachmentId: created.attachmentId,
      fileName: created.fileName,
      mimeType: created.mimeType,
      alt: parsed.alt,
      width: parsed.width,
      align: parsed.align,
    });

    return res.status(201).json(
      mcpOk({
        attachment: created,
        ...markup,
      }),
    );
  } catch (e: any) {
    const message = e?.message || 'uploadWikiAttachment failed';
    if (message.includes('not allowed') || message.includes('too large')) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'uploadWikiAttachment failed', { message }));
  }
});

// Gate 2: replaceWikiAttachmentContent (base64 JSON)
router.put('/wiki/attachments/:attachmentId/content', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const parsed = parseMcpReplaceBody({ ...req.body, attachmentId: req.params.attachmentId });
    if (parsed.error) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', parsed.error));
    }

    const decoded = decodeMcpBase64Upload(parsed.contentBase64!);
    if (!decoded.ok) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', decoded.message));
    }

    const result = await replaceWikiAttachmentContent({
      attachmentId: parsed.attachmentId!,
      actor: actor(req),
      buffer: decoded.buffer,
      mimeType: parsed.mimeType!,
    });

    if (result === 'not_found') {
      return res.status(404).json(mcpErr('NOT_FOUND', 'Attachment not found'));
    }
    if (result === 'forbidden') {
      return res.status(403).json(mcpErr('FORBIDDEN', 'Not allowed to replace this attachment'));
    }
    if (result === 'invalid') {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', 'Invalid replacement file'));
    }

    return res.json(mcpOk({ success: true }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'replaceWikiAttachmentContent failed', { message: e?.message }));
  }
});

// Gate 2: deleteWikiAttachment (referenced guard)
router.delete('/wiki/attachments/:attachmentId', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const deleteIfReferenced =
      req.body?.deleteIfReferenced === true || req.query.deleteIfReferenced === 'true';

    const result = await deleteWikiAttachmentMcp({
      attachmentId: req.params.attachmentId,
      actor: actor(req),
      deleteIfReferenced,
    });

    if (result.status === 'not_found') {
      return res.status(404).json(mcpErr('NOT_FOUND', 'Attachment not found'));
    }
    if (result.status === 'forbidden') {
      return res.status(403).json(mcpErr('FORBIDDEN', 'Not allowed to delete this attachment'));
    }
    if (result.status === 'referenced') {
      return res.status(409).json(
        mcpErr('ATTACHMENT_REFERENCED', 'Attachment is referenced by wiki page content', {
          referencedBy: result.referencedBy,
        }),
      );
    }

    return res.json(mcpOk({ success: true }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'deleteWikiAttachment failed', { message: e?.message }));
  }
});

// NGDEV-362-P1: getActivitySearchSchema (searchable keys/operators/value identifiers)
router.post('/activities/search-schema', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
    if (!workspaceId) {
      return res.status(422).json(mcpErr('VALIDATION_ERROR', 'workspaceId is required'));
    }
    const schema = await getActivitySearchSchema({
      actorId: a.userId,
      globalRole: a.globalRole,
      workspaceId,
      activityTypeKey: typeof body.activityTypeKey === 'string' ? body.activityTypeKey : undefined,
      boardId: typeof body.boardId === 'string' ? body.boardId : undefined,
    });
    return res.json(mcpOk(schema));
  } catch (e: any) {
    if (e instanceof ActivitySearchValidationError) {
      return res.status(e.statusCode).json(mcpErr('VALIDATION_ERROR', e.message, e.details));
    }
    if (e instanceof WorkspaceAuthzError) {
      return res.status(e.statusCode).json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.message));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getActivitySearchSchema failed', { message: e?.message }));
  }
});

// NG-724-P9-B / NGDEV-362-P1: searchActivities (lean DTOs + structured labels filter)
router.post('/activities/search', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const arr = (v: unknown): string[] | undefined => (Array.isArray(v) ? (v as string[]) : undefined);
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    const num = (v: unknown): number | undefined =>
      typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : undefined;

    let labels: { operator: string; values: string[] } | undefined;
    if (body.labels != null) {
      if (typeof body.labels !== 'object' || Array.isArray(body.labels)) {
        return res.status(422).json(mcpErr('VALIDATION_ERROR', 'labels must be an object with operator and values'));
      }
      const raw = body.labels as Record<string, unknown>;
      labels = {
        operator: typeof raw.operator === 'string' ? raw.operator : '',
        values: arr(raw.values) ?? [],
      };
    }

    let customFields:
      | Array<{ fieldId?: string; fieldKey?: string; values: string[] }>
      | undefined;
    if (body.customFields != null) {
      if (!Array.isArray(body.customFields)) {
        return res.status(422).json(mcpErr('VALIDATION_ERROR', 'customFields must be an array'));
      }
      customFields = body.customFields.map((entry) => {
        const raw = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
        return {
          fieldId: typeof raw.fieldId === 'string' ? raw.fieldId : undefined,
          fieldKey: typeof raw.fieldKey === 'string' ? raw.fieldKey : undefined,
          values: arr(raw.values) ?? [],
        };
      });
    }

    const result = await mcpSearchActivities({
      actorId: a.userId,
      globalRole: a.globalRole,
      workspaceIds: arr(body.workspaceIds),
      statusKeys: arr(body.statusKeys),
      typeKeys: arr(body.typeKeys),
      assigneeIds: arr(body.assigneeIds),
      reporterIds: arr(body.reporterIds),
      parentIds: arr(body.parentIds),
      priorityIds: arr(body.priorityIds),
      labels: labels as any,
      customFields,
      q: str(body.q),
      updatedAfter: str(body.updatedAfter),
      updatedBefore: str(body.updatedBefore),
      pageSize: num(body.pageSize),
      cursor: str(body.cursor),
      fields: arr(body.fields),
    });

    return res.json(mcpOk(result));
  } catch (e: any) {
    if (e instanceof ActivitySearchValidationError) {
      return res.status(e.statusCode).json(mcpErr('VALIDATION_ERROR', e.message, e.details));
    }
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'searchActivities failed', { message: e?.message }));
  }
});

// NG-724-P9-B: getActivityCatalog (workspaces/statuses/types/users — for config validation/discovery)
router.get('/catalog', authenticateToken, async (req, res) => {
  try {
    const a = actor(req);
    const workspaceIds =
      typeof req.query.workspaceIds === 'string' && req.query.workspaceIds.trim()
        ? req.query.workspaceIds.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    const catalog = await getActivityCatalog({ actorId: a.userId, globalRole: a.globalRole, workspaceIds });
    return res.json(mcpOk(catalog));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getActivityCatalog failed', { message: e?.message }));
  }
});

// Gate 1: getActivity (reuse existing activity query service)
router.get('/activities/:id', authenticateToken, async (req, res) => {
  try {
    // NGDEV-467: caller must be able to view activities in the activity's own workspace.
    try {
      await assertActivityPermission(actor(req), req.params.id, 'VIEW_ACTIVITIES');
    } catch (e) {
      if (e instanceof WorkspaceAuthzError) {
        return res
          .status(e.statusCode)
          .json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', e.statusCode === 404 ? 'Activity not found' : 'Access denied'));
      }
      throw e;
    }
    const activity = await prisma.activity.findUnique({
      where: { id: req.params.id },
      include: {
        activityType: { select: { id: true, key: true, name: true, icon: true, color: true } },
        currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
        reporter: { select: { id: true, email: true, fullName: true } },
        assignee: { select: { id: true, email: true, fullName: true } },
        creator: { select: { id: true, email: true, fullName: true } },
        priorityOption: { select: { id: true, key: true, name: true, color: true, weight: true } },
        workspace: { select: { id: true } },
        fieldValues: { select: { id: true, createdAt: true, updatedAt: true, ...mcpStoredFieldValueSelect } },
      },
    });
    if (!activity) return res.status(404).json(mcpErr('NOT_FOUND', 'Activity not found'));
    return res.json(
      mcpOk({
        activity: {
          ...activity,
          fieldValues: activity.fieldValues.map((row) => toMcpActivityFieldValue(row)),
        },
      }),
    );
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'getActivity failed', { message: e?.message }));
  }
});

// Gate 4: updateActivity (shared UI-parity service)
router.patch('/activities/:id', authenticateToken, async (req, res) => {
  const write = requireWriteEnabled();
  if (!write.ok) return res.status(write.status).json(mcpErr('FORBIDDEN', write.message));

  try {
    const a = actor(req);
    const patch = typeof req.body?.patch === 'object' && req.body.patch ? req.body.patch : null;
    if (!patch) return res.status(422).json(mcpErr('VALIDATION_ERROR', 'patch is required'));

    const result = await updateActivityFieldsShared({
      activityId: req.params.id,
      actorUserId: a.userId,
      actorGlobalRole: a.globalRole,
      patch,
    });
    if (!result.ok) {
      return res.status(result.status).json(mcpErr(result.code, result.message));
    }
    return res.json(mcpOk({ activity: result.activity }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'updateActivity failed', { message: e?.message }));
  }
});

// Gate 1: listWorkspaceActivities (simple list; adapters should evolve to reuse list/search engines)
router.get('/workspaces/:id/activities', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.params.id;
    const limit = clampLimit(req.query.limit);

    // NGDEV-467: caller must be able to view activities in this workspace.
    try {
      await assertWorkspacePermission(actor(req), workspaceId, 'VIEW_ACTIVITIES');
    } catch (e) {
      if (e instanceof WorkspaceAuthzError) {
        return res.status(e.statusCode).json(mcpErr(e.statusCode === 404 ? 'NOT_FOUND' : 'FORBIDDEN', 'Access denied'));
      }
      throw e;
    }

    const items = await prisma.activity.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        key: true,
        summary: true,
        updatedAt: true,
        activityType: { select: { key: true, name: true, icon: true, color: true } },
      },
    });

    return res.json(mcpOk({ items }));
  } catch (e: any) {
    return res.status(500).json(mcpErr('INTERNAL_ERROR', 'listWorkspaceActivities failed', { message: e?.message }));
  }
});

export default router;

