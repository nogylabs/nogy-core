/** Legacy display label for anonymized users (NG-708 / NGF-051). Kept for detection only. */
export const DELETED_USER_DISPLAY_NAME = 'Deleted User';

const DELETED_USER_SUFFIX_RE = /^Deleted u-[0-9a-fA-F]{6}$/i;

/** `Deleted u-<last 6 chars of userId>` — stable, distinguishable, anonymized. */
export function formatDeletedUserDisplayName(userId: string): string {
  return `Deleted u-${userId.slice(-6)}`;
}

export function isDeletedUserDisplayName(fullName: string | null | undefined): boolean {
  const n = (fullName || '').trim();
  return n === DELETED_USER_DISPLAY_NAME || DELETED_USER_SUFFIX_RE.test(n);
}
