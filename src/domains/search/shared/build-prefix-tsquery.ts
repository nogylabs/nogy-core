/**
 * NG-746 PR2 — safe prefix-aware tsquery input for `to_tsquery('simple', …)`.
 *
 * Examples:
 * - "Tan" → "tan:*"
 * - "Frank La" → "frank & la:*"
 * - "NG-605" → "ng & 605:*" (simple config splits on hyphen)
 *
 * Only [a-z0-9] tokens are accepted (parameterized; no SQL injection via operators).
 * Returns null when there is nothing searchable — caller should skip the prefix OR-branch.
 */
export function buildPrefixTsQueryInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tokens = trimmed
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && /^[a-z0-9]+$/.test(t));

  if (tokens.length === 0) return null;

  if (tokens.length === 1) {
    return `${tokens[0]}:*`;
  }

  const head = tokens.slice(0, -1).join(' & ');
  const last = tokens[tokens.length - 1];
  return `${head} & ${last}:*`;
}
