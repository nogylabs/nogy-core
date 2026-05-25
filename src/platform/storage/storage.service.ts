import { Readable } from 'stream';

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

/** Legacy activity-style partitioned keys (`aa/bb/{uuid}`). */
const LEGACY_PARTITIONED_KEY = /^[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** User avatars: no hashed fanout — see NG-110 / `.cursor/rules/backend/storage-topology.mdc`. */
const PERSONAL_AVATAR_KEY =
  /^personal\/avatars\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9-]{8,}\.(webp|png|jpg|jpeg|gif|bin)$/i;

/** Future: activity blobs under domain prefix + partition. */
const ACTIVITIES_ATTACHMENT_KEY =
  /^activities\/attachments\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** Wiki page attachments (NG-511 / NGF-043). */
const WIKI_ATTACHMENT_KEY =
  /^wiki\/attachments\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

/** New user avatars (NG-511). */
const USERS_AVATAR_KEY =
  /^users\/avatars\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9-]{8,}\.(webp|png|jpg|jpeg|gif|bin)$/i;

export function createPartitionedStorageKey(fileId: string): string {
  const normalized = fileId.trim().toLowerCase();
  if (normalized.length < 4) {
    throw new Error('fileId must be at least 4 characters');
  }

  return `${normalized.slice(0, 2)}/${normalized.slice(2, 4)}/${normalized}`;
}

/** Activity attachments: domain prefix + hashed fanout — see NG-110 / `storage-topology.mdc`. */
export function createActivityAttachmentStorageKey(fileId: string): string {
  return `activities/attachments/${createPartitionedStorageKey(fileId)}`;
}

/** Wiki attachments: workspace + page prefix + hashed fanout (NG-511). */
export function createWikiAttachmentStorageKey(
  workspaceId: string,
  wikiPageId: string,
  fileId: string
): string {
  const ws = workspaceId.trim().toLowerCase();
  const page = wikiPageId.trim().toLowerCase();
  return `wiki/attachments/${ws}/${page}/${createPartitionedStorageKey(fileId)}`;
}

function extForAvatarMime(mimeType: string): string {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('png')) return 'png';
  if (m.includes('gif')) return 'gif';
  return 'bin';
}

/** `personal/avatars/{userId}/{storedFileId}.{ext}` — legacy reads (NG-110). */
export function createPersonalAvatarStorageKey(userId: string, fileId: string, mimeType: string): string {
  const uid = userId.trim().toLowerCase();
  const fid = fileId.trim().toLowerCase();
  return `personal/avatars/${uid}/${fid}.${extForAvatarMime(mimeType)}`;
}

/** `users/avatars/{userId}/{storedFileId}.{ext}` — new writes (NG-511). */
export function createUserAvatarStorageKey(userId: string, fileId: string, mimeType: string): string {
  const uid = userId.trim().toLowerCase();
  const fid = fileId.trim().toLowerCase();
  return `users/avatars/${uid}/${fid}.${extForAvatarMime(mimeType)}`;
}

export function assertValidStorageKey(key: string): void {
  if (!key || typeof key !== 'string' || key.includes('..') || key.startsWith('/')) {
    throw new Error('Invalid storage key format');
  }
  if (LEGACY_PARTITIONED_KEY.test(key)) return;
  if (PERSONAL_AVATAR_KEY.test(key)) return;
  if (USERS_AVATAR_KEY.test(key)) return;
  if (ACTIVITIES_ATTACHMENT_KEY.test(key)) return;
  if (WIKI_ATTACHMENT_KEY.test(key)) return;
  throw new Error('Invalid storage key format');
}
