const SNIPPET_MAX = 120;

/** NG-605-P2: trim excerpt around query for quick-find preview. */
export function trimSnippetAroundMatch(text: string, q: string, maxLen = SNIPPET_MAX): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const ql = q.trim().toLowerCase();
  if (!ql) return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;

  const idx = trimmed.toLowerCase().indexOf(ql);
  if (idx < 0) {
    return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;
  }

  const half = Math.floor((maxLen - ql.length) / 2);
  let start = Math.max(0, idx - half);
  let end = Math.min(trimmed.length, start + maxLen);
  if (end - start < maxLen) start = Math.max(0, end - maxLen);

  let slice = trimmed.slice(start, end);
  if (start > 0) slice = `…${slice}`;
  if (end < trimmed.length) slice = `${slice}…`;
  return slice;
}

/** Show snippet when query matches P1 description excerpt. */
export function buildActivitySearchSnippet(
  q: string,
  _key: string,
  _summary: string,
  excerpt: string | null | undefined,
): string | null {
  if (!excerpt?.trim()) return null;
  const ql = q.trim().toLowerCase();
  if (ql.length < 2) return null;
  if (!excerpt.toLowerCase().includes(ql)) return null;
  return trimSnippetAroundMatch(excerpt, q);
}
