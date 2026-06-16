import { isRasterImageMime } from '../services/wiki-image-optimize.service.js';

export type WikiImageFigureAlign = 'left' | 'center' | 'right';

const DEFAULT_WIDTH = 700;

function escapeAttr(value: string): string {
  return value.replace(/"/g, '&quot;').replace(/</g, '');
}

function escapeMarkdownLinkText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/]/g, '\\]');
}

export function wikiAttachmentPreviewSrc(attachmentId: string): string {
  return `/api/wiki/attachments/${attachmentId}/download?variant=preview`;
}

export function wikiAttachmentOriginalSrc(attachmentId: string): string {
  return `/api/wiki/attachments/${attachmentId}/download?variant=original`;
}

/** Locked NG-513 / NG-721-P11 figure syntax — internal wiki attachment URL only. */
export function buildWikiImageFigureMarkup(
  attachmentId: string,
  alt: string,
  width: number = DEFAULT_WIDTH,
  align: WikiImageFigureAlign = 'center'
): string {
  const src = wikiAttachmentPreviewSrc(attachmentId);
  const alignClass = `nogira-img-align-${align}`;
  const safeAlt = escapeAttr(alt.trim() || 'image');
  const lines = [
    `<figure class="${alignClass}">`,
    '  <img',
    `    src="${src}"`,
    `    width="${Math.round(width)}"`,
    `    alt="${safeAlt}"`,
    '  />',
    '</figure>',
  ];
  return `\n\n${lines.join('\n')}\n\n`;
}

export function buildWikiAttachmentLinkMarkup(attachmentId: string, fileName: string): string {
  const href = wikiAttachmentOriginalSrc(attachmentId);
  return `[${escapeMarkdownLinkText(fileName.trim() || 'file')}](${href})`;
}

export function buildSuggestedMarkupForAttachment(params: {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  alt?: string;
  width?: number;
  align?: WikiImageFigureAlign;
}): { suggestedMarkup?: string; suggestedLinkMarkup?: string } {
  if (isRasterImageMime(params.mimeType)) {
    return {
      suggestedMarkup: buildWikiImageFigureMarkup(
        params.attachmentId,
        params.alt ?? params.fileName,
        params.width,
        params.align ?? 'center'
      ),
    };
  }
  return {
    suggestedLinkMarkup: buildWikiAttachmentLinkMarkup(params.attachmentId, params.fileName),
  };
}
