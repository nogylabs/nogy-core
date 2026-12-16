import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('private issuance, concurrent use, revocation and self-hosted first start', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nogy-setup-'));
  process.env.NOGY_CONFIG_DIR = dir;
  process.env.NOGY_HOSTED = 'true';
  const tokens = await import('./install-bootstrap-token-store.js');
  const sessions = await import('./setup-session.js');
  const output: string[] = [];
  const log = console.log;
  console.log = (...args) => output.push(args.join(' '));
  try {
    await tokens.ensureInstallBootstrapToken();
    assert.equal(tokens.getInstallBootstrapTokenMeta().present, false);
    const first = await tokens.mintInstallBootstrapToken();
    assert.equal(output.length, 0);
    const claims = await Promise.all([tokens.redeemSetupCode(first.token), tokens.redeemSetupCode(first.token)]);
    assert.equal(claims.filter(Boolean).length, 1);
    const session = sessions.createSetupSession(claims.find(Boolean)!);
    assert(sessions.isValidSetupSession(session.sessionId));
    assert.equal(await tokens.redeemSetupCode(first.token), null);
    await tokens.mintInstallBootstrapToken({ force: true });
    assert.equal(sessions.isValidSetupSession(session.sessionId), false);
    assert.equal(output.length, 0);
    tokens.invalidateInstallBootstrapToken();
    delete process.env.NOGY_HOSTED;
    delete process.env.NOGY_INSTALL_TOKEN_LOG;
    await tokens.ensureInstallBootstrapToken();
    await tokens.ensureInstallBootstrapToken();
    assert.equal(output.filter(x => x.includes('ng_install_')).length, 1);
  } finally {
    console.log = log;
    fs.rmSync(dir, { recursive: true });
  }
});
