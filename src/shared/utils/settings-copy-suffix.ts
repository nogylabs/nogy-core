/** Settings clone name suffix: `copy YYYY-MM-DD HHmm` (local server time). */
export function buildSettingsCopySuffix(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `copy ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function buildSettingsCopyName(baseName: string, now = new Date()): string {
  const trimmed = baseName.trim() || 'Untitled';
  return `${trimmed} (${buildSettingsCopySuffix(now)})`;
}
