import { createReadStream } from 'fs';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { assertValidStorageKey, StorageAdapter } from './storage.service.js';

export class LocalStorageAdapter implements StorageAdapter {
  constructor(private readonly storageRoot: string) {}

  async putObject(key: string, data: Buffer | string, _contentType?: string): Promise<string> {
    const filePath = this.resolvePathForKey(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, data);
    return key;
  }

  async getObject(key: string): Promise<Buffer> {
    const filePath = this.resolvePathForKey(key);
    return readFile(filePath);
  }

  async createReadStream(key: string): Promise<Readable> {
    const filePath = this.resolvePathForKey(key);
    return createReadStream(filePath);
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolvePathForKey(key);
    await rm(filePath, { force: true });
  }

  private resolvePathForKey(key: string): string {
    assertValidStorageKey(key);

    const resolvedRoot = path.resolve(this.storageRoot);
    const resolvedPath = path.resolve(resolvedRoot, key);
    if (!resolvedPath.startsWith(`${resolvedRoot}${path.sep}`) && resolvedPath !== resolvedRoot) {
      throw new Error('Storage key resolves outside storage root');
    }

    return resolvedPath;
  }
}
