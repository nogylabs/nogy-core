import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

// application-config reads NOGIRA_CONFIG_DIR at import time, so set it before loading the module.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ng-jwt-secret-'));
process.env.NOGIRA_CONFIG_DIR = configDir;

const mod = await import('./jwt-secret.js');
const { isWeakJwtSecret, initJwtSecret, signSessionToken, verifySessionToken, WeakJwtSecretError, __resetJwtSecretForTests } = mod;

const STRONG = 'k3J9xQ2vL8mN4pR7tW1zY6bC5dF0gH2jK4lM8nP3qS7uV9wX';
const savedEnv = { JWT_SECRET: process.env.JWT_SECRET, NODE_ENV: process.env.NODE_ENV };

describe('jwt-secret (NGDEV-468)', () => {
  beforeEach(() => {
    __resetJwtSecretForTests();
    fs.rmSync(path.join(configDir, 'jwt-secret'), { force: true });
  });
  afterEach(() => {
    process.env.JWT_SECRET = savedEnv.JWT_SECRET;
    process.env.NODE_ENV = savedEnv.NODE_ENV;
  });

  it('flags short and published sample secrets as weak', () => {
    for (const s of ['dev-secret', 'change-me-in-dev', 'change-me-in-qa', 'change-me-use-a-long-random-string', 'secret', 'x'.repeat(31)]) {
      assert.equal(isWeakJwtSecret(s), true, s);
    }
    assert.equal(isWeakJwtSecret(STRONG), false);
  });

  it('refuses a weak secret in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'change-me-in-dev';
    assert.throws(() => initJwtSecret(), WeakJwtSecretError);
  });

  it('allows a weak secret outside production (warns)', () => {
    process.env.NODE_ENV = 'development';
    process.env.JWT_SECRET = 'change-me-in-dev';
    assert.equal(initJwtSecret(), 'change-me-in-dev');
  });

  it('generates, persists (0600) and reuses a secret when JWT_SECRET is empty', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = '';
    const first = initJwtSecret();
    assert.equal(isWeakJwtSecret(first), false);
    const file = path.join(configDir, 'jwt-secret');
    assert.equal(fs.readFileSync(file, 'utf8'), first);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    __resetJwtSecretForTests();
    assert.equal(initJwtSecret(), first);
  });

  it('rejects tokens signed with another secret and accepts its own', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = STRONG;
    const token = signSessionToken({ userId: 'u1' });
    assert.equal(verifySessionToken<{ userId: string }>(token).userId, 'u1');
    __resetJwtSecretForTests();
    process.env.JWT_SECRET = `${STRONG}-rotated`;
    assert.throws(() => verifySessionToken(token));
  });
});
