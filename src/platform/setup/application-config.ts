import fs from 'fs';
import path from 'path';
import { envNogy } from '../env/nogy-env.js';

const CONFIG_DIR = envNogy(process.env, 'CONFIG_DIR') || '/data/config';
const RUNTIME_ENV_FILE = path.join(CONFIG_DIR, 'runtime.env');
const APPLICATION_JSON_FILE = path.join(CONFIG_DIR, 'application.json');

export type PersistedDatabaseConfig = {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
};

export type PersistedApplicationConfig = {
  databaseUrl?: string;
  database?: PersistedDatabaseConfig;
};

function ensureConfigDir(): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
}

export function buildDatabaseUrl(db: PersistedDatabaseConfig): string {
  const user = encodeURIComponent(db.username);
  const pass = encodeURIComponent(db.password);
  return `postgresql://${user}:${pass}@${db.host}:${db.port}/${db.database}`;
}

/** ENV wins over persisted files (NG-077 hybrid priority). */
export function getEffectiveDatabaseUrl(): string | null {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }

  if (fs.existsSync(RUNTIME_ENV_FILE)) {
    const content = fs.readFileSync(RUNTIME_ENV_FILE, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (key === 'DATABASE_URL') {
        const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (value) return value;
      }
    }
  }

  if (fs.existsSync(APPLICATION_JSON_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(APPLICATION_JSON_FILE, 'utf8')) as PersistedApplicationConfig;
      if (parsed.databaseUrl?.trim()) return parsed.databaseUrl.trim();
      if (parsed.database) return buildDatabaseUrl(parsed.database);
    } catch {
      // ignore malformed persisted config
    }
  }

  return null;
}

export function preloadPersistedConfig(): void {
  const url = getEffectiveDatabaseUrl();
  if (url && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = url;
  }
}

export function persistDatabaseConfig(input: {
  databaseUrl?: string;
  database?: PersistedDatabaseConfig;
}): string {
  ensureConfigDir();
  const databaseUrl =
    input.databaseUrl?.trim() ||
    (input.database ? buildDatabaseUrl(input.database) : null);
  if (!databaseUrl) {
    throw new Error('databaseUrl or database fields required');
  }

  const payload: PersistedApplicationConfig = {
    databaseUrl,
    ...(input.database ? { database: input.database } : {}),
  };
  fs.writeFileSync(APPLICATION_JSON_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });
  fs.writeFileSync(RUNTIME_ENV_FILE, `DATABASE_URL=${databaseUrl}\n`, { mode: 0o600 });

  process.env.DATABASE_URL = databaseUrl;

  return databaseUrl;
}

export function getConfigPaths(): { configDir: string; runtimeEnvFile: string; applicationJsonFile: string } {
  return {
    configDir: CONFIG_DIR,
    runtimeEnvFile: RUNTIME_ENV_FILE,
    applicationJsonFile: APPLICATION_JSON_FILE,
  };
}
