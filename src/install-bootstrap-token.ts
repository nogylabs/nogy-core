#!/usr/bin/env node
/**
 * Regenerate first-install bootstrap token (24h).
 *
 * Usage:
 *   npm run install-bootstrap-token
 *   node dist/install-bootstrap-token.js
 *   docker exec nogy-core node dist/install-bootstrap-token.js
 *
 * Does not create an admin user — use emergency-admin for post-init recovery.
 */

import fs from 'node:fs';
import path from 'node:path';
import { getConfigPaths } from './platform/setup/application-config.js';
import { hostedSetup, lockSetup, mintInstallBootstrapToken } from './platform/setup/install-bootstrap-token-store.js';

async function main() {
  if (hostedSetup()) {
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv[2] !== '--issue' ||
        process.argv[3] !== process.env.NOGY_TENANT || !process.env.NOGY_TENANT) {
      throw new Error('Use the private operator terminal');
    }
    const release = lockSetup();
    try {
      const { getSetupStatus } = await import('./platform/setup/setup-status.service.js');
      const status = await getSetupStatus();
      if (status.state !== 'ADMIN_REQUIRED' || status.setupCompleted || status.loginEnabled ||
          !process.env.DATABASE_URL || fs.existsSync(path.join(getConfigPaths().configDir, 'instance-initialized.json'))) {
        throw new Error('Instance is not awaiting its first administrator');
      }
      const issued = await mintInstallBootstrapToken({ force: true });
      process.stdout.write(issued.token + '\n');
    } finally { release(); }
    return;
  }
  console.log('🔑 NoGy installation bootstrap token');
  console.log('======================================\n');
  try {
    await mintInstallBootstrapToken({ force: true });
    console.log('✅ New installation token issued (valid 24 hours).');
    process.exit(0);
  } catch (e) {
    console.error('❌ Failed to mint installation token:', e instanceof Error ? e.message : e);
    process.exit(1);
  }
}

void main().catch(() => {
  console.error('Installation code refused. Check tenant, initialization and setup lock.');
  process.exitCode = 1;
});
