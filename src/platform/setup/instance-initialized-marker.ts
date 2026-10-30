import fs from 'fs';
import path from 'path';
import { getConfigPaths } from './application-config.js';

const FILE_NAME = 'instance-initialized.json';

type MarkerFile = {
  initialized: true;
  markedAt: string;
};

function ensureConfigDir(): string {
  const { configDir } = getConfigPaths();
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  }
  return configDir;
}

function markerPath(): string {
  return path.join(ensureConfigDir(), FILE_NAME);
}

/** Durable signal that this instance finished first-run setup (survives DB outages). */
export function markInstanceInitializedOnDisk(): void {
  const payload: MarkerFile = {
    initialized: true,
    markedAt: new Date().toISOString(),
  };
  fs.writeFileSync(markerPath(), JSON.stringify(payload, null, 2), { mode: 0o600 });
}

export function isInstanceInitializedMarkerPresent(): boolean {
  const p = markerPath();
  if (!fs.existsSync(p)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as MarkerFile;
    return parsed?.initialized === true;
  } catch {
    return false;
  }
}
