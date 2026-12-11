import fs from 'fs';
import path from 'path';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getConfigPaths } from '../setup/application-config.js';

/**
 * Single source of truth for the session JWT signing secret (NGDEV-468 / NGB-109).
 *
 * Resolution order:
 * 1. `JWT_SECRET` env when it is set and strong.
 * 2. `JWT_SECRET` set but weak → refuse in production, warn in other environments.
 * 3. `JWT_SECRET` unset/empty → reuse or generate a random secret persisted in the config dir.
 *
 * There is intentionally no hard-coded fallback.
 */

const SECRET_FILE_NAME = 'jwt-secret';
const MIN_SECRET_LENGTH = 32;
const ALGORITHM = 'HS256' as const;

const KNOWN_WEAK_SECRETS = new Set([
  'dev-secret',
  'secret',
  'changeme',
  'change-me',
  'jwt-secret',
  'jwtsecret',
  'nogira',
  'nogy',
  'password',
]);

let cachedSecret: string | null = null;

export class WeakJwtSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WeakJwtSecretError';
  }
}

export function isWeakJwtSecret(value: string): boolean {
  const secret = value.trim();
  if (secret.length < MIN_SECRET_LENGTH) return true;
  const lower = secret.toLowerCase();
  if (KNOWN_WEAK_SECRETS.has(lower)) return true;
  if (lower.startsWith('change-me') || lower.startsWith('changeme')) return true;
  return false;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

function secretFilePath(): string {
  return path.join(getConfigPaths().configDir, SECRET_FILE_NAME);
}

function readPersistedSecret(): string | null {
  try {
    const p = secretFilePath();
    if (!fs.existsSync(p)) return null;
    const value = fs.readFileSync(p, 'utf8').trim();
    return value && !isWeakJwtSecret(value) ? value : null;
  } catch {
    return null;
  }
}

function persistNewSecret(): string {
  const value = randomBytes(48).toString('base64url');
  const { configDir } = getConfigPaths();
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(secretFilePath(), value, { mode: 0o600 });
  return value;
}

/** Resolve the secret once at startup. Throws WeakJwtSecretError when production config is unsafe. */
export function initJwtSecret(): string {
  if (cachedSecret) return cachedSecret;

  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv) {
    if (isWeakJwtSecret(fromEnv)) {
      const message =
        '[auth] JWT_SECRET is weak (shorter than 32 characters or a known sample value). ' +
        'Set a long random value, or leave JWT_SECRET empty to auto-generate one.';
      if (isProduction()) {
        throw new WeakJwtSecretError(message);
      }
      console.warn(`⚠️  ${message} Continuing because NODE_ENV is not production.`);
    }
    cachedSecret = fromEnv;
    return cachedSecret;
  }

  const persisted = readPersistedSecret();
  if (persisted) {
    cachedSecret = persisted;
    console.log('[auth] JWT_SECRET not set — using the persisted instance secret');
    return cachedSecret;
  }

  try {
    cachedSecret = persistNewSecret();
    console.log('[auth] JWT_SECRET not set — generated and persisted a new instance secret');
    return cachedSecret;
  } catch (e) {
    const message = `[auth] JWT_SECRET not set and the config dir is not writable (${
      e instanceof Error ? e.message : String(e)
    }).`;
    if (isProduction()) {
      throw new WeakJwtSecretError(`${message} Set JWT_SECRET or mount a writable config dir.`);
    }
    console.warn(`⚠️  ${message} Using an in-memory secret; sessions will not survive a restart.`);
    cachedSecret = randomBytes(48).toString('base64url');
    return cachedSecret;
  }
}

export function getJwtSecret(): string {
  return cachedSecret ?? initJwtSecret();
}

export function signSessionToken(
  payload: Record<string, unknown>,
  expiresIn: jwt.SignOptions['expiresIn'] = '48h',
): string {
  return jwt.sign(payload, getJwtSecret(), { algorithm: ALGORITHM, expiresIn });
}

export function verifySessionToken<T extends object = { userId?: string }>(token: string): T {
  return jwt.verify(token, getJwtSecret(), { algorithms: [ALGORITHM] }) as T;
}

/** Test helper only. */
export function __resetJwtSecretForTests(): void {
  cachedSecret = null;
}
