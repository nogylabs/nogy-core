import { WIKI_PREVIEW_FILE_PREFIX } from './wiki-attachment-url.js';

/** Plain text for search snippets — strips markdown and internal wiki img tags (NG-513). */
export function stripWikiMarkdownForSnippet(markdown: string, maxLen = 200): string {
  let text = markdown
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/#{1,6}\s+/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxLen) {
    text = `${text.slice(0, maxLen - 1)}…`;
  }
  return text;
}

export function isWikiPreviewStoredFileName(name: string): boolean {
  return name.startsWith(WIKI_PREVIEW_FILE_PREFIX);
}
