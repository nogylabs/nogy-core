export interface StorageAdapter {
  putObject(key: string, data: Buffer | string, contentType?: string): Promise<string>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

class UnconfiguredStorageAdapter implements StorageAdapter {
  async putObject(_key: string, _data: Buffer | string, _contentType?: string): Promise<string> {
    throw new Error('Storage adapter not configured');
  }

  async getObject(_key: string): Promise<Buffer> {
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
