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

const STORAGE_KEY_REGEX = /^[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9-]{8,}$/i;

export function createPartitionedStorageKey(fileId: string): string {
  const normalized = fileId.trim().toLowerCase();
  if (normalized.length < 4) {
    throw new Error('fileId must be at least 4 characters');
  }

  return `${normalized.slice(0, 2)}/${normalized.slice(2, 4)}/${normalized}`;
}

export function assertValidStorageKey(key: string): void {
  if (!STORAGE_KEY_REGEX.test(key)) {
    throw new Error('Invalid storage key format');
  }
}
