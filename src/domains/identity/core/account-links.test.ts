import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { issueActivation, manageInvitation, newAccountToken } from './account-links.js';

test('account links use 32 URL-safe random bytes', () => {
  const tokens = new Set(Array.from({ length: 128 }, newAccountToken));
  assert.equal(tokens.size, 128);
  for (const token of tokens) {
    assert.match(token, /^[\w-]{43}$/);
    assert.equal(Buffer.from(token, 'base64url').length, 32);
  }
});

test('invitation access follows current delivery settings and keeps links out of logs', async (t) => {
  const saved = process.env.NOGY_SMTP_MANAGED;
  process.env.NOGY_SMTP_MANAGED = 'false';
  t.after(() => {
    if (saved === undefined) delete process.env.NOGY_SMTP_MANAGED;
    else process.env.NOGY_SMTP_MANAGED = saved;
  });
  let smtpEnabled = false;
  let stored = '';
  const logs: unknown[][] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    t.mock.method(console, method, (...args: unknown[]) => logs.push(args));
  }
  const tx = {
    user: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.id, 'user');
      assert.equal(where.password, null);
      assert.equal(where.emailVerified, false);
      assert.equal(where.lifecycleStatus, 'ACTIVE');
      assert.deepEqual(where.origin, { in: ['ADMIN_CREATED', 'INVITED'] });
      return { email: 'invited@example.invalid' };
    } },
    passwordToken: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.purpose, 'ACCOUNT_ACTIVATION');
      assert.equal(where.used, false);
      assert.ok(where.expiresAt);
      return stored ? { token: stored } : null;
    } },
  };
  const db = {
    instanceSettings: { findUnique: async () => ({ smtpEnabled }) },
    passwordToken: { create: async ({ data }: { data: { token: string } }) => {
      stored = data.token;
      return { id: 'test' };
    } },
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  assert.equal(await manageInvitation('user', 'copy', db), null);
  assert.equal(await manageInvitation('user', 'resend', db), null);
  const result = await issueActivation('user', 'invited@example.invalid', false, db);
  assert.ok(stored);
  assert.ok(!result.includes(stored));
  const copied = await manageInvitation('user', 'copy', db);
  assert.ok(copied?.link?.endsWith('/activate/' + stored));
  assert.equal(await manageInvitation('user', 'renew', db), null);
  smtpEnabled = true;
  assert.equal(await manageInvitation('user', 'copy', db), null);
  assert.equal(await manageInvitation('user', 'renew', db), null);
  assert.ok(!JSON.stringify(logs).includes(stored));
});
