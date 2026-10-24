export function appVersion(): string {
  return (process.env.APP_VERSION || '').trim();
}

export function appVersionLabel(): string {
  const raw = appVersion();
  if (!raw) return '';
  return /^v/i.test(raw) ? raw : `v${raw}`;
}
