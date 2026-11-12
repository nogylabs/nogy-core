import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertWikiEdit,
  assertWikiManage,
  assertWikiView,
  canWikiManage,
} from '../wiki-authz.js';
import {
  createWikiPage,
  duplicateWikiPage,
  ensureWikiHomePage,
  extractWikiAttachmentIdsFromMarkdown,
  getWikiPageById,
  getWikiPageByIdIncludingArchived,
  getWikiTreeForWorkspace,
  getWorkspaceIdForPage,
  moveWikiPage,
  reorderWikiPages,
  restoreWikiAttachmentsForPages,
  updateWikiPage,
  WikiTreeCycleError,
  WikiValidationError,
  WikiVersionConflictError,
} from '../services/wiki-page.service.js';
import {
  getWikiPageAncestors,
  listWikiBranch,
} from '../services/wiki-navigation.service.js';
import {
  archiveWikiPageSubtree,
  purgeArchivedWikiPage,
  restoreWikiPage,
  WikiArchiveError,
} from '../services/wiki-archive.service.js';
import {
  assertArchiveWikiPages,
  assertDeleteArchivedItems,
  assertRestoreArchivedItems,
} from '../../../platform/authz/archive-authz.js';
import {
  emitPlatformWikipageCreated,
  emitPlatformWikipageUpdated,
  emitPlatformWikipageViewed,
} from '../../../platform/events/platform-product-event-emitters.js';
import { exportWikiPageToPdf, WikiExportError } from '../services/wiki-export.service.js';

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
  if (error instanceof WikiVersionConflictError) {
    return res.status(409).json({ error: error.message, code: 'VERSION_CONFLICT' });
  }
  if (error instanceof WikiTreeCycleError) {
    return res.status(400).json({ error: error.message });
  }
  if (error instanceof WikiValidationError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error('wiki route error:', error);
  return res.status(500).json({ error: 'Wiki request failed' });
}

router.get('/pages/:id/export/pdf', authenticateToken, async (req, res) => {
  try {
    const result = await exportWikiPageToPdf({ pageId: req.params.id, actor: actor(req) });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    return res.send(result.buffer);
  } catch (error) {
    if (error instanceof WikiExportError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    return handleError(res, error);
  }
});

router.get('/tree/:workspaceId', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.params.workspaceId;
    const a = actor(req);
    await assertWikiView(a, workspaceId);
    await ensureWikiHomePage(workspaceId, a.userId);

    // NG-734-P17: branch mode when parentId is present; legacy full tree otherwise.
    const parentId = typeof req.query.parentId === 'string' ? req.query.parentId : undefined;
    if (parentId) {
      const branch = await listWikiBranch({
        workspaceId,
        parentId,
        limit: req.query.limit,
        cursor: req.query.cursor,
        aroundPageId: req.query.aroundPageId,
      });
      return res.json(branch);
    }

    const tree = await getWikiTreeForWorkspace(workspaceId);
    return res.json({ tree });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/pages/:id/ancestors', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    await assertWikiView(actor(req), workspaceId);
    const ancestors = await getWikiPageAncestors(req.params.id);
    return res.json(ancestors);
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/duplicate', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const page = await duplicateWikiPage({ pageId: req.params.id, userId: a.userId });
    return res.status(201).json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

/** NG-726-P19 — move page (+ descendants) to parent in same or other workspace */
router.post('/pages/:id/move', authenticateToken, async (req, res) => {
  try {
    const sourceWorkspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!sourceWorkspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const targetWorkspaceId =
      typeof req.body?.targetWorkspaceId === 'string' ? req.body.targetWorkspaceId.trim() : '';
    if (!targetWorkspaceId) {
      return res.status(400).json({ error: 'targetWorkspaceId is required' });
    }
    const parentPageId =
      req.body?.parentPageId === undefined
        ? undefined
        : req.body.parentPageId === null || req.body.parentPageId === ''
          ? null
          : String(req.body.parentPageId);

    const a = actor(req);
    await assertWikiManage(a, sourceWorkspaceId);
    await assertWikiManage(a, targetWorkspaceId);

    const page = await moveWikiPage({
      pageId: req.params.id,
      userId: a.userId,
      targetWorkspaceId,
      parentPageId,
    });
    return res.json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.patch('/pages/reorder', authenticateToken, async (req, res) => {
  try {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }
    await assertWikiManage(actor(req), workspaceId);
    await reorderWikiPages({
      workspaceId,
      items: items.map((item: any) => ({
        id: String(item.id),
        sortOrder: Number(item.sortOrder),
        parentPageId: item.parentPageId === undefined ? undefined : item.parentPageId,
      })),
    });
    return res.json({ ok: true });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages', authenticateToken, async (req, res) => {
  try {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const { page } = await createWikiPage({
      workspaceId,
      userId: a.userId,
      parentPageId: req.body?.parentPageId ?? null,
      title: typeof req.body?.title === 'string' ? req.body.title : '',
      contentMarkdown: typeof req.body?.contentMarkdown === 'string' ? req.body.contentMarkdown : '',
    });
    await prisma.$transaction((tx) =>
      emitPlatformWikipageCreated(tx, {
        pageId: page.id,
        workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.status(201).json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const existing = await prisma.wikiPage.findFirst({
      where: { id: req.params.id },
      select: {
        id: true,
        title: true,
        slug: true,
        archivedAt: true,
        archivedBy: { select: { fullName: true, email: true } },
        wikiSpace: { select: { workspaceId: true } },
      },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const workspaceId = existing.wikiSpace.workspaceId;
    await assertWikiView(actor(req), workspaceId);

    if (existing.archivedAt) {
      const a = actor(req);
      const canViewArchive =
        isSystemAdmin(a.globalRole) ||
        isAdmin(a.globalRole) ||
        (await can(a.userId, a.globalRole, workspaceId, 'VIEW_ARCHIVE'));
      if (!canViewArchive) {
        return res.json({
          restricted: true,
          archived: true,
          key: existing.slug,
          title: existing.title,
          workspaceId,
          archivedAt: existing.archivedAt.toISOString(),
          archivedBy: existing.archivedBy?.fullName || existing.archivedBy?.email || null,
        });
      }
    }

    const page = existing.archivedAt
      ? await getWikiPageByIdIncludingArchived(req.params.id)
      : await getWikiPageById(req.params.id);
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    if (!page.archivedAt) {
      const attachmentIds = extractWikiAttachmentIdsFromMarkdown(page.contentMarkdown);
      if (attachmentIds.length > 0) {
        const brokenCount = await prisma.storedFile.count({
          where: { id: { in: attachmentIds }, deletedAt: { not: null } },
        });
        if (brokenCount > 0) {
          await restoreWikiAttachmentsForPages([page.id]);
        }
      }
    }
    const a = actor(req);
    await prisma.$transaction((tx) =>
      emitPlatformWikipageViewed(tx, {
        pageId: page.id,
        workspaceId: page.workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.put('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertWikiEdit(a, workspaceId);
    const lastKnownVersionNumber = Number(req.body?.lastKnownVersionNumber);
    if (!Number.isInteger(lastKnownVersionNumber)) {
      return res.status(400).json({ error: 'lastKnownVersionNumber is required' });
    }
    const allowReparent = await canWikiManage(a, workspaceId);
    const page = await updateWikiPage({
      pageId: req.params.id,
      userId: a.userId,
      lastKnownVersionNumber,
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      contentMarkdown:
        typeof req.body?.contentMarkdown === 'string' ? req.body.contentMarkdown : undefined,
      parentPageId: req.body?.parentPageId !== undefined ? req.body.parentPageId : undefined,
      allowReparent,
    });
    await prisma.$transaction((tx) =>
      emitPlatformWikipageUpdated(tx, {
        pageId: page.id,
        workspaceId,
        actorUserId: a.userId,
      }),
    );
    return res.json({ page });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/pages/:id/archive', authenticateToken, async (req, res) => {
  try {
    const workspaceId = await getWorkspaceIdForPage(req.params.id);
    if (!workspaceId) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertArchiveWikiPages(a.userId, a.globalRole, workspaceId);
    await archiveWikiPageSubtree({ pageId: req.params.id, actorId: a.userId });
    return res.json({ ok: true });
  } catch (error) {
    if (error instanceof WikiArchiveError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    return handleError(res, error);
  }
});

router.post('/pages/:id/restore', authenticateToken, async (req, res) => {
  try {
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.id },
      select: { wikiSpace: { select: { workspaceId: true } } },
    });
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    const a = actor(req);
    await assertRestoreArchivedItems(a.userId, a.globalRole, page.wikiSpace.workspaceId);
    await restoreWikiPage({ pageId: req.params.id, actorId: a.userId });
    return res.json({ ok: true });
  } catch (error) {
    if (error instanceof WikiArchiveError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    return handleError(res, error);
  }
});

router.delete('/pages/:id', authenticateToken, async (req, res) => {
  try {
    const page = await prisma.wikiPage.findUnique({
      where: { id: req.params.id },
      select: { archivedAt: true, wikiSpace: { select: { workspaceId: true } }, title: true },
    });
    if (!page) {
      return res.status(404).json({ error: 'Page not found' });
    }
    if (!page.archivedAt) {
      return res.status(403).json({
        error: 'Active wiki pages cannot be permanently deleted. Archive the page first, then purge from the workspace Archive page.',
        code: 'ARCHIVE_REQUIRED',
      });
    }
    const a = actor(req);
    await assertDeleteArchivedItems(a.userId, a.globalRole, page.wikiSpace.workspaceId);
    await purgeArchivedWikiPage({ pageId: req.params.id, actorId: a.userId });
    return res.json({ ok: true });
  } catch (error) {
    if (error instanceof WikiArchiveError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    return handleError(res, error);
  }
});

export default router;
