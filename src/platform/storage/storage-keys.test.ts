import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  STORAGE_DOMAIN_PREFIXES,
  createActivityAttachmentStorageKey,
  createPartitionedStorageKey,
  createStorageKeyForDomain,
  createWikiAttachmentStorageKey,
} from './storage-keys.js';
import { assertValidStorageKey } from './storage.service.js';

const SAMPLE_UUID = 'ec7f99a4-cc98-485e-9515-e614cb1dabd5';
const SAMPLE_USER = '550e8400-e29b-41d4-a716-446655440000';

describe('createPartitionedStorageKey', () => {
  it('derives aa/bb from first four hex chars', () => {
    assert.equal(createPartitionedStorageKey(SAMPLE_UUID), `ec/7f/${SAMPLE_UUID}`);
  });
});

describe('createStorageKeyForDomain', () => {
  it('builds flat wiki attachment key', () => {
    assert.equal(
      createWikiAttachmentStorageKey(SAMPLE_UUID),
      `wiki/attachments/ec/7f/${SAMPLE_UUID}`
    );
  });

  it('builds flat activity attachment key', () => {
    assert.equal(
      createActivityAttachmentStorageKey(SAMPLE_UUID),
      `activities/attachments/ec/7f/${SAMPLE_UUID}`
    );
  });

  it('maps every partitioned domain to STORAGE_DOMAIN_PREFIXES', () => {
    for (const domain of ['ACTIVITY_ATTACHMENT', 'WIKI_ATTACHMENT'] as const) {
      const key = createStorageKeyForDomain(domain, SAMPLE_UUID);
      assert.ok(key.startsWith(`${STORAGE_DOMAIN_PREFIXES[domain]}/`));
    }
  });

  it('builds user avatar key with userId', () => {
    const key = createStorageKeyForDomain('USER_AVATAR', SAMPLE_UUID, {
      userId: SAMPLE_USER,
      mimeType: 'image/png',
    });
    assert.equal(key, `users/avatars/${SAMPLE_USER}/${SAMPLE_UUID}.png`);
  });

  it('throws when USER_AVATAR lacks userId', () => {
    assert.throws(() => createStorageKeyForDomain('USER_AVATAR', SAMPLE_UUID), /userId/i);
  });
});

describe('assertValidStorageKey', () => {
  it('accepts flat wiki keys', () => {
    assert.doesNotThrow(() =>
      assertValidStorageKey(`wiki/attachments/ec/7f/${SAMPLE_UUID}`)
    );
  });

  it('accepts legacy nested wiki keys', () => {
    const nested = `wiki/attachments/${SAMPLE_USER}/${SAMPLE_UUID}/ec/7f/${SAMPLE_UUID}`;
    assert.doesNotThrow(() => assertValidStorageKey(nested));
  });

  it('accepts activity attachment keys', () => {
    assert.doesNotThrow(() =>
      assertValidStorageKey(`activities/attachments/ec/7f/${SAMPLE_UUID}`)
    );
  });

  it('accepts form logo keys', () => {
    assert.doesNotThrow(() =>
      assertValidStorageKey(`forms/logos/ec/7f/${SAMPLE_UUID}`)
    );
  });

  it('accepts portal and Help Centre logo keys', () => {
    const portalLogo = createStorageKeyForDomain('PORTAL_LOGO', SAMPLE_UUID);
    const helpCentreLogo = createStorageKeyForDomain('HELP_CENTRE_LOGO', SAMPLE_UUID);
    assert.equal(portalLogo, `portals/logos/${SAMPLE_UUID}.png`);
    assert.equal(helpCentreLogo, `system/help-centre/logos/${SAMPLE_UUID}.png`);
    assert.doesNotThrow(() => assertValidStorageKey(portalLogo));
    assert.doesNotThrow(() => assertValidStorageKey(helpCentreLogo));
  });

  it('accepts users avatar keys', () => {
    assert.doesNotThrow(() =>
      assertValidStorageKey(`users/avatars/${SAMPLE_USER}/${SAMPLE_UUID}.webp`)
    );
  });

  it('rejects path traversal', () => {
    assert.throws(() => assertValidStorageKey('../etc/passwd'));
  });
});
