import { Readable } from 'stream';
import {
  createActivityAttachmentStorageKey,
  createPartitionedStorageKey,
  createUserAvatarStorageKey,
  createWikiAttachmentStorageKey,
} from './storage-keys.js';

export {
  createActivityAttachmentStorageKey,
  createPartitionedStorageKey,
  createUserAvatarStorageKey,
  createWikiAttachmentStorageKey,
  createStorageKeyForDomain,
  STORAGE_DOMAIN_PREFIXES,
} from './storage-keys.js';
export type { StorageDomain } from './storage-keys.js';

export interface StorageAdapter {
  putObject(key: string, data: Buffer | string, contentType?: string): Promise<string>;
  getObject(key: string): Promise<Buffer>;
  createReadStream(key: string): Promise<Readable>;
  deleteObject(key: string): Promise<void>;
}

class UnconfiguredStorageAdapter implements StorageAdapter {
  async putObject(_key: string, _data: Buffer | string, _contentType?: string): Promise<string> {
    throw new Error('Storage adapter not configured');
  }

  async getObject(_key: string): Promise<Buffer> {
    throw new Error('Storage adapter not configured');
  }

  async createReadStream(_key: string): Promise<Readable> {
    throw new Error('Storage adapter not configured');
  }

  async deleteObject(_key: string): Promise<void> {
    throw new Error('Storage adapter not configured');
  }
}

let activeAdapter: StorageAdapter = new UnconfiguredStorageAdapter();

export function configureStorageAdapter(adapter: StorageAdapter): void {
  activeAdapter = adapter;
}

export function getStorageAdapter(): StorageAdapter {
  return activeAdapter;
}

/** Legacy root-relative partitioned keys (`aa/bb/{uuid}`). */
const LEGACY_PARTITIONED_KEY = /^[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** Read-only: pre-NG-511 personal avatar blobs (not in canonical topology). */
const PERSONAL_AVATAR_KEY =
  /^personal\/avatars\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9-]{8,}\.(webp|png|jpg|jpeg|gif|bin)$/i;

const ACTIVITIES_ATTACHMENT_KEY =
  /^activities\/attachments\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** Flat wiki attachments (NG-518). */
const WIKI_ATTACHMENT_KEY =
  /^wiki\/attachments\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** Nested wiki keys from NG-511 — read/delete only; DB may still reference these. */
const WIKI_ATTACHMENT_KEY_LEGACY =
  /^wiki\/attachments\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

const CHALLENGE_STEP_IMAGE_KEY =
  /^challenges\/steps\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

const FORM_LOGO_KEY =
  /^forms\/logos\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

const USERS_AVATAR_KEY =
  /^users\/avatars\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9-]{8,}\.(webp|png|jpg|jpeg|gif|bin)$/i;

export function assertValidStorageKey(key: string): void {
  if (!key || typeof key !== 'string' || key.includes('..') || key.startsWith('/')) {
    throw new Error('Invalid storage key format');
  }
  if (LEGACY_PARTITIONED_KEY.test(key)) return;
  if (PERSONAL_AVATAR_KEY.test(key)) return;
  if (USERS_AVATAR_KEY.test(key)) return;
  if (ACTIVITIES_ATTACHMENT_KEY.test(key)) return;
  if (WIKI_ATTACHMENT_KEY.test(key)) return;
  if (WIKI_ATTACHMENT_KEY_LEGACY.test(key)) return;
  if (CHALLENGE_STEP_IMAGE_KEY.test(key)) return;
  if (/^portals\/avatars\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{36}$/i.test(key)) return;
  if (/^portals\/logos\/[a-f0-9-]{36}\.png$/i.test(key)) return;
  if (/^system\/help-centre\/logos\/[a-f0-9-]{36}\.png$/i.test(key)) return;
  if (FORM_LOGO_KEY.test(key)) return;
  throw new Error('Invalid storage key format');
}
