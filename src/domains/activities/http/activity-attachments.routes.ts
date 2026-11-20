import { Router } from 'express';
import multer from 'multer';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { emitActivityAttachmentAdded } from '../../notifications/activity-notification-emitters.js';
import { getStoredFileBufferById } from '../../../platform/storage/stored-file.service.js';
import {
  deleteActivityAttachment,
  getMaxUploadBytes,
  listActivityAttachments,
  resolveActivityAttachment,
  uploadActivityAttachment,
} from '../attachments/activity-attachment.service.js';
import { isPreviewableMime } from '../attachments/activity-attachment.types.js';

const router = Router();

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: getMaxUploadBytes() },
});

function contentDisposition(originalName: string, mode: 'attachment' | 'inline'): string {
  const safe = originalName.replace(/[\r\n"]/g, '_').trim() || 'download';
  const encoded = encodeURIComponent(originalName.replace(/[\r\n"]/g, ''));
  return `${mode}; filename="${safe}"; filename*=UTF-8''${encoded}`;
}

router.get('/activities/:activityId/attachments', authenticateToken, async (req, res) => {
  try {
    const { activityId } = req.params;
    const user = (req as any).user;
    const items = await listActivityAttachments({
      activityId,
      viewerUserId: user.userId,
      viewerGlobalRole: user.globalRole,
    });

    if (items === null) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    return res.json({ items });
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('List activity attachments error:', error);
    return res.status(500).json({ error: 'Failed to fetch attachments' });
  }
});

router.post(
  '/activities/:activityId/attachments',
  authenticateToken,
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        const max = getMaxUploadBytes();
        if ((err as any).code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `File too large (max ${max} bytes)` });
        }
        console.error('Upload middleware error:', err);
        return res.status(400).json({ error: 'Invalid upload' });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const { activityId } = req.params;
      const user = (req as any).user;
      const file = req.file;

      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({ error: 'file field is required' });
      }

      const originalFileName = file.originalname?.trim() || 'upload';
      const mimeType = file.mimetype || 'application/octet-stream';

      const created = await uploadActivityAttachment({
        activityId,
        uploadedByUserId: user.userId,
        viewerGlobalRole: user.globalRole,
        buffer: file.buffer,
        originalFileName,
        mimeType,
      });

      if (!created) {
        return res.status(404).json({ error: 'Activity not found' });
      }

      const snap = await prisma.activity.findUnique({
        where: { id: activityId },
        select: {
          id: true,
          workspaceId: true,
          key: true,
          summary: true,
          reporterId: true,
          assigneeId: true,
        },
      });
      if (snap) {
        await prisma.$transaction(async (tx) => {
          await emitActivityAttachmentAdded(tx, {
            activityId: snap.id,
            workspaceId: snap.workspaceId,
            key: snap.key,
            summary: snap.summary,
            reporterId: snap.reporterId,
            assigneeId: snap.assigneeId,
            actorUserId: user.userId,
            fileName: originalFileName,
          });
        });
      }

      return res.status(201).json(created);
    } catch (error: any) {
      if (error instanceof WorkspaceAuthzError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Upload activity attachment error:', error);
      return res.status(500).json({ error: 'Failed to upload attachment' });
    }
  },
);

router.get(
  '/activities/:activityId/attachments/:attachmentId/download',
  authenticateToken,
  async (req, res) => {
    try {
      const { activityId, attachmentId } = req.params;
      const user = (req as any).user;
      const meta = await resolveActivityAttachment({
        activityId,
        attachmentId,
        viewerUserId: user.userId,
        viewerGlobalRole: user.globalRole,
      });
      if (!meta) {
        return res.status(404).json({ error: 'Attachment not found' });
      }

      const buffer = await getStoredFileBufferById(attachmentId);
      if (!buffer) {
        return res.status(404).json({ error: 'Attachment not found' });
      }

      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Content-Disposition', contentDisposition(meta.originalFileName, 'attachment'));
      return res.send(buffer);
    } catch (error: any) {
      if (error instanceof WorkspaceAuthzError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Download activity attachment error:', error);
      return res.status(500).json({ error: 'Failed to download attachment' });
    }
  },
);

router.get(
  '/activities/:activityId/attachments/:attachmentId/preview',
  authenticateToken,
  async (req, res) => {
    try {
      const { activityId, attachmentId } = req.params;
      const user = (req as any).user;
      const meta = await resolveActivityAttachment({
        activityId,
        attachmentId,
        viewerUserId: user.userId,
        viewerGlobalRole: user.globalRole,
      });
      if (!meta) {
        return res.status(404).json({ error: 'Attachment not found' });
      }

      if (!isPreviewableMime(meta.mimeType)) {
        return res.status(415).json({ error: 'Preview not supported for this file type' });
      }

      const buffer = await getStoredFileBufferById(attachmentId);
      if (!buffer) {
        return res.status(404).json({ error: 'Attachment not found' });
      }

      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Content-Disposition', contentDisposition(meta.originalFileName, 'inline'));
      return res.send(buffer);
    } catch (error: any) {
      if (error instanceof WorkspaceAuthzError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Preview activity attachment error:', error);
      return res.status(500).json({ error: 'Failed to preview attachment' });
    }
  },
);

router.delete(
  '/activities/:activityId/attachments/:attachmentId',
  authenticateToken,
  async (req, res) => {
    try {
      const { activityId, attachmentId } = req.params;
      const user = (req as any).user;
      const result = await deleteActivityAttachment({
        activityId,
        attachmentId,
        viewerUserId: user.userId,
        viewerGlobalRole: user.globalRole,
      });

      if (result === 'not_found') {
        return res.status(404).json({ error: 'Attachment not found' });
      }
      if (result === 'forbidden') {
        return res.status(403).json({ error: 'Not allowed to delete this attachment' });
      }

      return res.status(204).send();
    } catch (error: any) {
      console.error('Delete activity attachment error:', error);
      return res.status(500).json({ error: 'Failed to delete attachment' });
    }
  },
);

export default router;
