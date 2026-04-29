import { StorageAdapter } from './storage.service.js';

export class LocalStorageAdapter implements StorageAdapter {
  async putObject(_key: string, _data: Buffer | string, _contentType?: string): Promise<string> {
    throw new Error('LocalStorageAdapter not implemented yet');
  }

  async getObject(_key: string): Promise<Buffer> {
    throw new Error('LocalStorageAdapter not implemented yet');
  }

  async deleteObject(_key: string): Promise<void> {
    throw new Error('LocalStorageAdapter not implemented yet');
  }
}
