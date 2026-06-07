import { Router } from 'express';
import multer from 'multer';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertWhiteboardEdit,
  assertWhiteboardView,
  type WhiteboardActor,
} from '../whiteboard-authz.js';
import {
  archiveWhiteboard,
  purgeArchivedWhiteboard,
  restoreWhiteboard,
  WhiteboardArchiveError,
} from '../services/whiteboard-archive.service.js';
import {
  assertArchiveWhiteboards,
  assertDeleteArchivedItems,
  assertRestoreArchivedItems,
} from '../../../platform/authz/archive-authz.js';
import {
  createWhiteboard,
  getWhiteboardById,
  listWhiteboards,
  updateWhiteboard,
  WhiteboardNotFoundError,
  WhiteboardValidationError,
  WhiteboardVersionConflictError,
} from '../services/whiteboard.service.js';
import { cloneWhiteboard } from '../services/whiteboard-clone.service.js';
import {
  deleteWhiteboardAttachment,
  listWhiteboardAttachments,
  streamWhiteboardAttachmentDownload,
  uploadWhiteboardAttachment,
} from '../services/whiteboard-image.service.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

function actor(req: any): WhiteboardActor {
  return { userId: req.user.userId as string, globalRole: req.user.globalRole as string | undefined };
}

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

function handleServiceError(res: any, err: unknown): boolean {
  if (err instanceof WhiteboardNotFoundError) {
    res.status(404).json({ success: false, message: err.message });
    return true;
  }
  if (err instanceof WhiteboardVersionConflictError) {
    res.status(409).json({ success: false, code: 'VERSION_CONFLICT', message: err.message });
    return true;
  }
  if (err instanceof WhiteboardValidationError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  if (err instanceof WhiteboardArchiveError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

// GET /api/workspaces/:workspaceId/whiteboards
router.get('/:workspaceId/whiteboards', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    await assertWhiteboardView(actor(req), workspaceId);

    const page = req.query.page ? Number(req.query.page) : undefined;
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;

    const result = await listWhiteboards({ workspaceId, q, page, pageSize });
    return res.json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards list', err);
    return res.status(500).json({ success: false, message: 'Failed to list whiteboards' });
  }
});

// POST /api/workspaces/:workspaceId/whiteboards
router.post('/:workspaceId/whiteboards', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    await assertWhiteboardEdit(actor(req), workspaceId);

    const { title, description } = req.body as { title?: string; description?: string | null };
    const board = await createWhiteboard({
      workspaceId,
      actor: actor(req),
      title: title ?? '',
      description,
    });
    return res.status(201).json(board);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards create', err);
    return res.status(500).json({ success: false, message: 'Failed to create whiteboard' });
  }
});

// GET /api/workspaces/:workspaceId/whiteboards/:id
router.get('/:workspaceId/whiteboards/:id', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardView(actor(req), workspaceId);

    const existing = await prisma.whiteboard.findFirst({
      where: { id: whiteboardId, workspaceId },
      select: {
        id: true,
        title: true,
        archivedAt: true,
        archivedBy: { select: { fullName: true, email: true } },
      },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Whiteboard not found' });
    }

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
          key: existing.title,
          title: existing.title,
          workspaceId,
          archivedAt: existing.archivedAt.toISOString(),
          archivedBy: existing.archivedBy?.fullName || existing.archivedBy?.email || null,
        });
      }
    }

    const board = await getWhiteboardById({
      workspaceId,
      whiteboardId,
      includeArchived: Boolean(existing.archivedAt),
    });
    return res.json(board);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards get', err);
    return res.status(500).json({ success: false, message: 'Failed to load whiteboard' });
  }
});

// PUT /api/workspaces/:workspaceId/whiteboards/:id
router.put('/:workspaceId/whiteboards/:id', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardEdit(actor(req), workspaceId);

    const body = req.body as {
      title?: string;
      description?: string | null;
      documentJson?: unknown;
      lastKnownVersionNumber?: number;
    };

    if (typeof body.lastKnownVersionNumber !== 'number') {
      return res.status(400).json({ success: false, message: 'lastKnownVersionNumber is required' });
    }

    const board = await updateWhiteboard({
      workspaceId,
      whiteboardId,
      actor: actor(req),
      title: body.title ?? '',
      description: body.description,
      documentJson: body.documentJson,
      lastKnownVersionNumber: body.lastKnownVersionNumber,
    });
    return res.json(board);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards put', err);
    return res.status(500).json({ success: false, message: 'Failed to save whiteboard' });
  }
});

// POST /api/workspaces/:workspaceId/whiteboards/:id/clone
router.post('/:workspaceId/whiteboards/:id/clone', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardEdit(actor(req), workspaceId);

    const board = await cloneWhiteboard({
      workspaceId,
      whiteboardId,
      actor: actor(req),
    });
    return res.status(201).json(board);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards clone', err);
    return res.status(500).json({ success: false, message: 'Failed to clone whiteboard' });
  }
});

// POST /api/workspaces/:workspaceId/whiteboards/:id/archive
router.post('/:workspaceId/whiteboards/:id/archive', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    const a = actor(req);
    await assertArchiveWhiteboards(a.userId, a.globalRole, workspaceId);
    await archiveWhiteboard({ whiteboardId, actorId: a.userId });
    return res.json({ ok: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards archive', err);
    return res.status(500).json({ success: false, message: 'Failed to archive whiteboard' });
  }
});

// POST /api/workspaces/:workspaceId/whiteboards/:id/restore
router.post('/:workspaceId/whiteboards/:id/restore', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    const a = actor(req);
    await assertRestoreArchivedItems(a.userId, a.globalRole, workspaceId);
    await restoreWhiteboard({ whiteboardId, actorId: a.userId });
    return res.json({ ok: true });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards restore', err);
    return res.status(500).json({ success: false, message: 'Failed to restore whiteboard' });
  }
});

// DELETE /api/workspaces/:workspaceId/whiteboards/:id — purge archived only
router.delete('/:workspaceId/whiteboards/:id', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    const a = actor(req);
    await assertDeleteArchivedItems(a.userId, a.globalRole, workspaceId);
    await purgeArchivedWhiteboard({ whiteboardId, actorId: a.userId });
    return res.status(204).send();
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboards delete', err);
    return res.status(500).json({ success: false, message: 'Failed to delete whiteboard' });
  }
});

// POST /api/workspaces/:workspaceId/whiteboards/:id/attachments
router.post('/:workspaceId/whiteboards/:id/attachments', upload.single('file'), async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardEdit(actor(req), workspaceId);

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'file is required' });
    }

    const result = await uploadWhiteboardAttachment({
      workspaceId,
      whiteboardId,
      actor: actor(req),
      file: req.file,
    });
    return res.status(201).json(result);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboard attachment upload', err);
    return res.status(500).json({ success: false, message: 'Failed to upload attachment' });
  }
});

// GET /api/workspaces/:workspaceId/whiteboards/:id/attachments
router.get('/:workspaceId/whiteboards/:id/attachments', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardView(actor(req), workspaceId);

    const items = await listWhiteboardAttachments({ workspaceId, whiteboardId });
    return res.json({ items });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboard attachments list', err);
    return res.status(500).json({ success: false, message: 'Failed to list attachments' });
  }
});

// GET /api/workspaces/:workspaceId/whiteboards/:id/attachments/:fileId/download
router.get('/:workspaceId/whiteboards/:id/attachments/:fileId/download', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    const fileId = req.params.fileId as string;
    await assertWhiteboardView(actor(req), workspaceId);

    await streamWhiteboardAttachmentDownload({
      workspaceId,
      whiteboardId,
      fileId,
      res,
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboard attachment download', err);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: 'Failed to download attachment' });
    }
  }
});

// DELETE /api/workspaces/:workspaceId/whiteboards/:id/attachments/:fileId
router.delete('/:workspaceId/whiteboards/:id/attachments/:fileId', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    const fileId = req.params.fileId as string;
    await assertWhiteboardEdit(actor(req), workspaceId);

    await deleteWhiteboardAttachment({ workspaceId, whiteboardId, fileId, actor: actor(req) });
    return res.status(204).send();
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    if (handleServiceError(res, err)) return;
    console.error('whiteboard attachment delete', err);
    return res.status(500).json({ success: false, message: 'Failed to delete attachment' });
  }
});

export default router;
