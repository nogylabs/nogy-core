/** Internal marker row for optimized preview blobs (no WIKI_PAGE link). */
export const WIKI_PREVIEW_FILE_PREFIX = '.__wiki_preview__.';

export function wikiPreviewStoredFileName(originalFileId: string): string {
  return `${WIKI_PREVIEW_FILE_PREFIX}${originalFileId}`;
}

export function parseWikiPreviewOriginalFileId(originalFileName: string): string | null {
  if (!originalFileName.startsWith(WIKI_PREVIEW_FILE_PREFIX)) return null;
  const id = originalFileName.slice(WIKI_PREVIEW_FILE_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

export function wikiAttachmentDownloadPath(
  fileId: string,
  variant: 'preview' | 'original' = 'preview'
): string {
  const q = variant === 'original' ? 'variant=original' : 'variant=preview';
  return `/api/wiki/attachments/${fileId}/download?${q}`;
}
