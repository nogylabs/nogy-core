import { Router } from 'express';
import multer from 'multer';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import type { WikiActor } from '../wiki-authz.js';
import {
  deleteWikiAttachment,
  getWikiMaxUploadBytes,
  listWikiPageAttachments,
  replaceWikiAttachmentContent,
  resolveWikiAttachmentForDownload,
  streamWikiAttachmentDownload,
  uploadWikiPageAttachment,
} from '../services/wiki-attachment.service.js';

const router = Router();

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: getWikiMaxUploadBytes() },
});

function actor(req: any): WikiActor {
  return {
    userId: req.user.userId as string,
    globalRole: req.user.globalRole as string | undefined,
  };
}

function contentDisposition(originalName: string, mode: 'attachment' | 'inline'): string {
  const safe = originalName.replace(/[\r\n"]/g, '_').trim() || 'download';
  const encoded = encodeURIComponent(originalName.replace(/[\r\n"]/g, ''));
  return `${mode}; filename="${safe}"; filename*=UTF-8''${encoded}`;
}

function parseVariant(raw: unknown): 'preview' | 'original' {
  return raw === 'original' ? 'original' : 'preview';
}

router.get('/pages/:pageId/attachments', authenticateToken, async (req, res) => {
  try {
    const items = await listWikiPageAttachments({
      wikiPageId: req.params.pageId,
      actor: actor(req),
    });
    if (items === null) {
      return res.status(404).json({ error: 'Page not found' });
    }
    return res.json({ items });
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('List wiki attachments error:', error);
    return res.status(500).json({ error: 'Failed to fetch attachments' });
  }
});

router.post(
  '/attachments',
  authenticateToken,
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        const max = getWikiMaxUploadBytes();
        if ((err as any).code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `File too large (max ${max} bytes)` });
        }
        console.error('Wiki upload middleware error:', err);
        return res.status(400).json({ error: 'Invalid upload' });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const wikiPageId = typeof req.body?.wikiPageId === 'string' ? req.body.wikiPageId : '';
      if (!wikiPageId) {
        return res.status(400).json({ error: 'wikiPageId is required' });
      }

      const file = req.file;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({ error: 'file field is required' });
      }

      const created = await uploadWikiPageAttachment({
        wikiPageId,
        actor: actor(req),
        buffer: file.buffer,
        originalFileName: file.originalname?.trim() || 'upload',
        mimeType: file.mimetype || 'application/octet-stream',
      });

      if (!created) {
        return res.status(404).json({ error: 'Page not found' });
      }

      return res.status(201).json(created);
    } catch (error: any) {
      if (error instanceof WorkspaceAuthzError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error?.message || 'Failed to upload attachment';
      if (msg.includes('not allowed')) {
        return res.status(415).json({ error: msg });
      }
      if (msg.includes('too large')) {
        return res.status(413).json({ error: msg });
      }
      console.error('Upload wiki attachment error:', error);
      return res.status(500).json({ error: 'Failed to upload attachment' });
    }
  }
);

router.get('/attachments/:attachmentId/download', authenticateToken, async (req, res) => {
  try {
    const variant = parseVariant(req.query.variant);
    const meta = await resolveWikiAttachmentForDownload({
      attachmentId: req.params.attachmentId,
      variant,
      actor: actor(req),
    });
    if (!meta) {
      return res.status(404).json({ error: 'Attachment not found' });
    }

    const stream = await streamWikiAttachmentDownload({
      attachmentId: req.params.attachmentId,
      variant,
      actor: actor(req),
    });
    if (!stream) {
      return res.status(404).json({ error: 'Attachment not found' });
    }

    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader('Content-Length', String(meta.sizeBytes));
    res.setHeader(
      'Content-Disposition',
      contentDisposition(meta.originalFileName, meta.disposition)
    );
    stream.on('error', (err) => {
      console.error('Wiki attachment stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to download attachment' });
      } else {
        res.end();
      }
    });
    return stream.pipe(res);
  } catch (error: any) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Download wiki attachment error:', error);
    return res.status(500).json({ error: 'Failed to download attachment' });
  }
});

router.put(
  '/attachments/:attachmentId/content',
  authenticateToken,
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        const max = getWikiMaxUploadBytes();
        if ((err as any).code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `File too large (max ${max} bytes)` });
        }
        console.error('Wiki replace middleware error:', err);
        return res.status(400).json({ error: 'Invalid upload' });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const file = req.file;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({ error: 'file field is required' });
      }

      const result = await replaceWikiAttachmentContent({
        attachmentId: req.params.attachmentId,
        actor: actor(req),
        buffer: file.buffer,
        mimeType: file.mimetype || 'application/octet-stream',
      });

      if (result === 'not_found') {
        return res.status(404).json({ error: 'Attachment not found' });
      }
      if (result === 'forbidden') {
        return res.status(403).json({ error: 'Not allowed to replace this attachment' });
      }
      if (result === 'invalid') {
        return res.status(400).json({ error: 'Invalid replacement file' });
      }

      return res.status(204).send();
    } catch (error: any) {
      if (error instanceof WorkspaceAuthzError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('Replace wiki attachment error:', error);
      return res.status(500).json({ error: 'Failed to replace attachment' });
    }
  }
);

router.delete('/attachments/:attachmentId', authenticateToken, async (req, res) => {
  try {
    const result = await deleteWikiAttachment({
      attachmentId: req.params.attachmentId,
      actor: actor(req),
    });
    if (result === 'not_found') {
      return res.status(404).json({ error: 'Attachment not found' });
    }
    if (result === 'forbidden') {
      return res.status(403).json({ error: 'Not allowed to delete this attachment' });
    }
    return res.status(204).send();
  } catch (error: any) {
    console.error('Delete wiki attachment error:', error);
    return res.status(500).json({ error: 'Failed to delete attachment' });
  }
});

export default router;
