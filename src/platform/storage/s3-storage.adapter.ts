import { Readable } from 'stream';
import { StorageAdapter } from './storage.service.js';

export class S3StorageAdapter implements StorageAdapter {
  async putObject(_key: string, _data: Buffer | string, _contentType?: string): Promise<string> {
    throw new Error('S3StorageAdapter not implemented yet');
  }

  async getObject(_key: string): Promise<Buffer> {
    throw new Error('S3StorageAdapter not implemented yet');
  }

  async createReadStream(_key: string): Promise<Readable> {
    throw new Error('S3StorageAdapter not implemented yet');
  }

  async deleteObject(_key: string): Promise<void> {
    throw new Error('S3StorageAdapter not implemented yet');
  }
}
