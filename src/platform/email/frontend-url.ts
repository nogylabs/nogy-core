/** Single source for UI base URL in transactional email (NG-200). */
export function getFrontendBaseUrl(): string {
  const raw = process.env.FRONTEND_URL || 'http://localhost:3003';
  return raw.replace(/\/$/, '');
}
