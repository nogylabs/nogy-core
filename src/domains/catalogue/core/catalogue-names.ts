/** NG-759 — normalize catalogue display names for uniqueness. */
export function normalizeCatalogueName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function displayCatalogueName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}
