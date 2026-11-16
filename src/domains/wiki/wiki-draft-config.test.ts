import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { getWikiDraftTimingConfig, isWikiDraftLifecycleEnabled } from './wiki-draft-config.js';

/** Mirrors wiki-edit-lease.hashWikiContent without importing Prisma-backed modules. */
function hashWikiContent(markdown: string): string {
  return createHash('sha256').update(markdown, 'utf8').digest('hex');
}

const ENV_KEYS = [
  'WIKI_DRAFT_LIFECYCLE_ENABLED',
  'WIKI_DRAFT_LOCAL_IDLE_MS',
  'WIKI_DRAFT_AUTOSAVE_IDLE_MS',
  'WIKI_DRAFT_MAX_UNSAVED_MS',
  'WIKI_EDIT_HEARTBEAT_MS',
  'WIKI_EDIT_LEASE_TTL_MS',
  'WIKI_EDIT_INACTIVE_RELEASE_MS',
] as const;

const saved: Record<string, string | undefined> = {};

describe('wiki-draft-config (NG-774-P1)', () => {
  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('returns Q774.8 defaults', () => {
    const c = getWikiDraftTimingConfig();
    assert.equal(c.localIdleMs, 500);
    assert.equal(c.serverIdleMs, 30_000);
    assert.equal(c.maxUnsavedMs, 60_000);
    assert.equal(c.heartbeatMs, 30_000);
    assert.equal(c.leaseTtlMs, 120_000);
    assert.equal(c.inactiveReleaseMs, 300_000);
  });

  it('clamps maxUnsaved below serverIdle', () => {
    process.env.WIKI_DRAFT_AUTOSAVE_IDLE_MS = '45000';
    process.env.WIKI_DRAFT_MAX_UNSAVED_MS = '10000';
    const c = getWikiDraftTimingConfig();
    assert.equal(c.serverIdleMs, 45_000);
    assert.equal(c.maxUnsavedMs, 45_000);
  });

  it('lifecycle flag defaults on', () => {
    assert.equal(isWikiDraftLifecycleEnabled(), true);
    process.env.WIKI_DRAFT_LIFECYCLE_ENABLED = 'false';
    assert.equal(isWikiDraftLifecycleEnabled(), false);
  });
});

describe('hashWikiContent contract (NG-774-P1)', () => {
  it('is stable for identical markdown', () => {
    const a = hashWikiContent('# Hello\n\nworld');
    const b = hashWikiContent('# Hello\n\nworld');
    assert.equal(a, b);
    assert.match(a, /^[a-f0-9]{64}$/);
  });

  it('changes when content changes', () => {
    assert.notEqual(hashWikiContent('a'), hashWikiContent('b'));
  });
});
