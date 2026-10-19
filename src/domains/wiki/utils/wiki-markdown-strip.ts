import { WIKI_PREVIEW_FILE_PREFIX } from './wiki-attachment-url.js';

import { stripPlainTextForSearch } from '../../search/shared/strip-plain-text-for-search.js';

/** Plain text for search snippets — strips markdown and internal wiki img tags (NG-513). */
export function stripWikiMarkdownForSnippet(markdown: string, maxLen = 200): string {
  const text = stripPlainTextForSearch(markdown, maxLen);
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 1)}…`;
  }
  return text;
}

export function isWikiPreviewStoredFileName(name: string): boolean {
  return name.startsWith(WIKI_PREVIEW_FILE_PREFIX);
}
