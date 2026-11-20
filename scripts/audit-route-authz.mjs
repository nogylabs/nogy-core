#!/usr/bin/env node
/**
 * NGDEV-467 / NGB-108 — route authorization guard.
 *
 * Every Express handler behind `authenticateToken` must either call an authorization helper
 * (middleware or in-handler) or be listed in scripts/route-authz-allowlist.json with a reason.
 * A new route that only checks "logged in" fails this audit, so it cannot silently ship.
 *
 * NGDEV-461-P6.1: mutating handlers (POST/PUT/PATCH/DELETE) whose only authz is a read check
 * (`assertWorkspaceReadable` / `requireWorkspaceRead*`) also fail unless allowlisted with a reason
 * (e.g. POST used for read/export).
 *
 * Usage: node scripts/audit-route-authz.mjs [--list]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const domainsDir = path.join(root, 'src', 'domains');
const allowlistFile = path.join(root, 'scripts', 'route-authz-allowlist.json');

const ROUTE = /^router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/gm;
const AUTHZ = new RegExp(
  [
    String.raw`\brequire[A-Z]\w*\(`, // requireActivityPermission(...), requireWorkspacePermission(...)
    String.raw`\brequire(SystemAdmin|AdminOrSystemAdmin|AdminReadOnlyOrSystemAdmin|SessionJwt)\b`,
    String.raw`\bassert\w*\(`, // assertCan, assertActivityPermission, assertWikiView, ...
    String.raw`\bcan(\w+)?\(`, // can(), canEditCatalogueEntity(), canManageCatalogueGlobally()
    String.raw`canSeeWorkspaceInList|listDiscoverableWorkspaceIds`,
    String.raw`viewerUserId|actor\(req\)`,
    String.raw`globalRole\s*!==\s*'SYSTEM_ADMIN'`,
  ].join('|'),
  'g',
);

const READ_ONLY_AUTHZ =
  /\b(assertWorkspaceReadable|requireWorkspaceRead\w*)\s*\(/g;
const ANY_AUTHZ_CALL =
  /\b(assert\w+|require[A-Z]\w*|can(?:\w+)?)\s*\(/g;

const MUTATING = new Set(['post', 'put', 'patch', 'delete']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return walk(p);
    return d.name.endsWith('.routes.ts') ? [p] : [];
  });
}

function hasStrongAuthz(body) {
  const calls = [...body.matchAll(ANY_AUTHZ_CALL)].map((m) => m[1]);
  if (calls.length === 0) return false;
  const readOnlyNames = new Set(['assertWorkspaceReadable']);
  const strong = calls.some((name) => {
    if (readOnlyNames.has(name)) return false;
    if (/^requireWorkspaceRead/i.test(name)) return false;
    // requireWorkspacePermission is write-capable when used with MANAGE_* etc.
    return true;
  });
  return strong;
}

function isReadOnlyOnlyGuard(body) {
  const hasRead = READ_ONLY_AUTHZ.test(body);
  READ_ONLY_AUTHZ.lastIndex = 0;
  if (!hasRead) return false;
  return !hasStrongAuthz(body);
}

const missing = [];
const weakMutating = [];

for (const file of walk(domainsDir).sort()) {
  const text = fs.readFileSync(file, 'utf8');
  const matches = [...text.matchAll(ROUTE)];
  matches.forEach((m, i) => {
    const method = m[1].toLowerCase();
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text.slice(m.index, end);
    const head = body.slice(0, 400);
    // Router-level auth: some workspace routers rely on parent authenticateToken —
    // treat assertWorkspaceReadable presence as authenticated for this audit.
    const looksAuthed =
      head.includes('authenticateToken') ||
      /\bassertWorkspaceReadable\b/.test(body) ||
      /\brequire[A-Z]\w*\(/.test(head);
    if (!looksAuthed) return;

    const rel = path.relative(domainsDir, file).split(path.sep).join('/');
    const key = `${m[1].toUpperCase()} ${rel} ${m[2]}`;

    AUTHZ.lastIndex = 0;
    if (!AUTHZ.test(body)) {
      missing.push(key);
      return;
    }

    if (MUTATING.has(method) && isReadOnlyOnlyGuard(body)) {
      weakMutating.push(key);
    }
  });
}

if (process.argv.includes('--list')) {
  console.log('--- missing authz ---');
  console.log(missing.join('\n'));
  console.log('--- mutating with read-only-only guard ---');
  console.log(weakMutating.join('\n'));
  process.exit(0);
}

const allow = JSON.parse(fs.readFileSync(allowlistFile, 'utf8'));
const allowed = new Set(Object.keys(allow.routes));
const unexpectedMissing = missing.filter((r) => !allowed.has(r));
const unexpectedWeak = weakMutating.filter((r) => !allowed.has(r));
const flagged = [...new Set([...missing, ...weakMutating])];
const stale = [...allowed].filter((r) => !flagged.includes(r));

if (stale.length) {
  console.warn(
    `audit:route-authz: ${stale.length} allowlist entr${stale.length === 1 ? 'y is' : 'ies are'} no longer needed:`,
  );
  for (const r of stale) console.warn(`  - ${r}`);
}
let failed = false;
if (unexpectedMissing.length) {
  failed = true;
  console.error(
    `audit:route-authz: ${unexpectedMissing.length} authenticated route(s) have no authorization check:`,
  );
  for (const r of unexpectedMissing) console.error(`  ✘ ${r}`);
}
if (unexpectedWeak.length) {
  failed = true;
  console.error(
    `audit:route-authz: ${unexpectedWeak.length} mutating route(s) only use a read-level guard (assertWorkspaceReadable / requireWorkspaceRead*):`,
  );
  for (const r of unexpectedWeak) console.error(`  ✘ ${r}`);
  console.error(
    'Use assertActivityPermission / assertBoardPermission / assertCan with a write permission, or allowlist with reason (e.g. POST used for read).',
  );
}
if (failed) {
  console.error('Add a permission check or allowlist it with a reason.');
  process.exit(1);
}
console.log(
  `audit:route-authz: OK (${allowed.size} allowlisted, ${missing.length} missing-checked, ${weakMutating.length} weak-mutating reviewed)`,
);
