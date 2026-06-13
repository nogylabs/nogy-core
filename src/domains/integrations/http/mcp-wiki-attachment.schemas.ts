import { getWikiMaxUploadBytes, assertWikiUploadMime } from '../../wiki/services/wiki-attachment.service.js';

export type DecodedBase64Upload =
  | { ok: true; buffer: Buffer }
  | { ok: false; message: string };

export function decodeMcpBase64Upload(contentBase64: string): DecodedBase64Upload {
  if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
    return { ok: false, message: 'contentBase64 is required' };
  }

  const maxBytes = getWikiMaxUploadBytes();
  const maxBase64Len = Math.ceil((maxBytes * 4) / 3) + 16;
  if (contentBase64.length > maxBase64Len) {
    return { ok: false, message: `Base64 payload too large (max decoded ${maxBytes} bytes)` };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(contentBase64, 'base64');
  } catch {
    return { ok: false, message: 'Invalid base64 content' };
  }

  if (buffer.length === 0) {
    return { ok: false, message: 'Decoded file is empty' };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, message: `File too large (max ${maxBytes} bytes)` };
  }

  return { ok: true, buffer };
}

export function parseMcpUploadBody(body: unknown): {
  pageId?: string;
  fileName?: string;
  mimeType?: string;
  contentBase64?: string;
  alt?: string;
  width?: number;
  align?: 'left' | 'center' | 'right';
  error?: string;
} {
  if (!body || typeof body !== 'object') return { error: 'body is required' };

  const pageId = typeof (body as any).pageId === 'string' ? (body as any).pageId.trim() : '';
  if (!pageId) return { error: 'pageId is required' };

  const contentBase64 =
    typeof (body as any).contentBase64 === 'string' ? (body as any).contentBase64 : '';
  if (!contentBase64) return { error: 'contentBase64 is required' };

  const fileName =
    typeof (body as any).fileName === 'string' && (body as any).fileName.trim()
      ? (body as any).fileName.trim()
      : 'upload';

  const mimeType =
    typeof (body as any).mimeType === 'string' && (body as any).mimeType.trim()
      ? (body as any).mimeType.trim().toLowerCase()
      : 'application/octet-stream';

  try {
    assertWikiUploadMime(mimeType);
  } catch {
    return { error: 'File type not allowed for wiki attachments' };
  }

  const alt = typeof (body as any).alt === 'string' ? (body as any).alt : undefined;
  const widthRaw = (body as any).width;
  const width =
    typeof widthRaw === 'number' && Number.isFinite(widthRaw) ? Math.round(widthRaw) : undefined;
  const alignRaw = (body as any).align;
  const align =
    alignRaw === 'left' || alignRaw === 'center' || alignRaw === 'right' ? alignRaw : undefined;

  return { pageId, fileName, mimeType, contentBase64, alt, width, align };
}

export function parseMcpReplaceBody(body: unknown): {
  attachmentId?: string;
  fileName?: string;
  mimeType?: string;
  contentBase64?: string;
  error?: string;
} {
  if (!body || typeof body !== 'object') return { error: 'body is required' };

  const attachmentId =
    typeof (body as any).attachmentId === 'string' ? (body as any).attachmentId.trim() : '';
  if (!attachmentId) return { error: 'attachmentId is required' };

  const contentBase64 =
    typeof (body as any).contentBase64 === 'string' ? (body as any).contentBase64 : '';
  if (!contentBase64) return { error: 'contentBase64 is required' };

  const mimeType =
    typeof (body as any).mimeType === 'string' && (body as any).mimeType.trim()
      ? (body as any).mimeType.trim().toLowerCase()
      : 'application/octet-stream';

  try {
    assertWikiUploadMime(mimeType);
  } catch {
    return { error: 'File type not allowed for wiki attachments' };
  }

  const fileName =
    typeof (body as any).fileName === 'string' && (body as any).fileName.trim()
      ? (body as any).fileName.trim()
      : undefined;

  return { attachmentId, fileName, mimeType, contentBase64 };
}
