#!/usr/bin/env node
/**
 * Regenerate first-install bootstrap token (24h).
 *
 * Usage:
 *   npm run install-bootstrap-token
 *   node dist/install-bootstrap-token.js
 *   docker exec nogira-core node dist/install-bootstrap-token.js
 *
 * Does not create an admin user — use emergency-admin for post-init recovery.
 */

import { mintInstallBootstrapToken } from './platform/setup/install-bootstrap-token-store.js';

async function main() {
  console.log('🔑 NoGira installation bootstrap token');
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

void main();
