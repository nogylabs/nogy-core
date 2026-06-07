import { Router } from 'express';
import multer from 'multer';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  assertWhiteboardEdit,
  assertWhiteboardManage,
  assertWhiteboardView,
  type WhiteboardActor,
} from '../whiteboard-authz.js';
import {
  createWhiteboard,
  getWhiteboardById,
  listWhiteboards,
  softDeleteWhiteboard,
  updateWhiteboard,
  WhiteboardNotFoundError,
  WhiteboardValidationError,
  WhiteboardVersionConflictError,
} from '../services/whiteboard.service.js';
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

    const board = await getWhiteboardById({ workspaceId, whiteboardId });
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

// DELETE /api/workspaces/:workspaceId/whiteboards/:id
router.delete('/:workspaceId/whiteboards/:id', async (req: any, res) => {
  try {
    const workspaceId = req.params.workspaceId as string;
    const whiteboardId = req.params.id as string;
    await assertWhiteboardManage(actor(req), workspaceId);

    await softDeleteWhiteboard({ workspaceId, whiteboardId, actor: actor(req) });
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
