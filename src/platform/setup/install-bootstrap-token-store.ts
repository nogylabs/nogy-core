import fs from 'fs';
import path from 'path';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { getConfigPaths } from './application-config.js';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const FILE_NAME = 'install-bootstrap.json';

export type InstallBootstrapFile = {
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
};

function ensureConfigDir(): string {
  const { configDir } = getConfigPaths();
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  }
  return configDir;
}

function tokenFilePath(): string {
  return path.join(ensureConfigDir(), FILE_NAME);
}

function readFile(): InstallBootstrapFile | null {
  const p = tokenFilePath();
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as InstallBootstrapFile;
  } catch {
    return null;
  }
}

function writeFile(data: InstallBootstrapFile): void {
  fs.writeFileSync(tokenFilePath(), JSON.stringify(data, null, 2), { mode: 0o600 });
}

function mintPlaintext(): string {
  return `ng_install_${randomBytes(24).toString('base64url')}`;
}

async function hashToken(token: string): Promise<string> {
  return argon2.hash(token, { type: argon2.argon2id });
}

function logTokenBlock(token: string, expiresAt: Date): void {
  console.log('');
  console.log('========================================');
  console.log('   NOGIRA INSTALLATION TOKEN');
  console.log('========================================');
  console.log(`Token:     ${token}`);
  console.log(`Expires:   ${expiresAt.toISOString()} (24h)`);
  console.log('========================================');
  console.log('⚠️  Use this token in the first-install wizard.');
  console.log('    Restart will not print a new token.');
  console.log('    Regenerate: node dist/install-bootstrap-token.js');
  console.log('========================================');
  console.log('');
}

export function isInstallBootstrapTokenExpired(file: InstallBootstrapFile, now = new Date()): boolean {
  return new Date(file.expiresAt).getTime() <= now.getTime();
}

/** Mint a new token, persist hash, print plaintext once. */
export async function mintInstallBootstrapToken(options?: { force?: boolean }): Promise<{
  token: string;
  expiresAt: Date;
}> {
  const existing = readFile();
  if (!options?.force && existing && !isInstallBootstrapTokenExpired(existing)) {
    throw new Error('An unexpired installation token already exists. Use force regenerate CLI.');
  }

  const token = mintPlaintext();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + TOKEN_TTL_MS);
  writeFile({
    tokenHash: await hashToken(token),
    expiresAt: expiresAt.toISOString(),
    createdAt: createdAt.toISOString(),
  });
  logTokenBlock(token, expiresAt);
  return { token, expiresAt };
}

/**
 * Ensure a valid token exists for an uninitialized instance.
 * Does not remint on restart when unexpired; does not re-print plaintext.
 */
export async function ensureInstallBootstrapToken(): Promise<void> {
  const existing = readFile();
  if (existing && !isInstallBootstrapTokenExpired(existing)) {
    console.log(
      '[setup] Installation token already issued (valid until ' +
        existing.expiresAt +
        '). Use install-bootstrap-token CLI to regenerate.',
    );
    return;
  }
  await mintInstallBootstrapToken({ force: true });
}

export async function verifyInstallBootstrapToken(token: string): Promise<boolean> {
  const existing = readFile();
  if (!existing) return false;
  if (isInstallBootstrapTokenExpired(existing)) return false;
  try {
    return await argon2.verify(existing.tokenHash, token.trim());
  } catch {
    return false;
  }
}

export function invalidateInstallBootstrapToken(): void {
  const p = tokenFilePath();
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
  }
}

export function getInstallBootstrapTokenMeta(): {
  present: boolean;
  expired: boolean;
  expiresAt: string | null;
} {
  const existing = readFile();
  if (!existing) {
    return { present: false, expired: false, expiresAt: null };
  }
  return {
    present: true,
    expired: isInstallBootstrapTokenExpired(existing),
    expiresAt: existing.expiresAt,
  };
}
