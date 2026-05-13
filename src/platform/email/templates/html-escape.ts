/** Minimal HTML entity escape for mail bodies (user-supplied fields). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Safe `<strong>` wrapper for transactional mail (NG-098). */
export function htmlStrong(value: string): string {
  return `<strong>${escapeHtml(value)}</strong>`;
}
