import path from 'path';
import { LocalStorageAdapter } from './local-storage.adapter.js';
import { configureStorageAdapter } from './storage.service.js';

export function initializeStorage(): void {
  const driver = (process.env.NOGIRA_STORAGE_DRIVER || 'local').toLowerCase();
  if (driver !== 'local') {
    throw new Error(`Unsupported storage driver "${driver}"`);
  }

  const storageRoot = process.env.NOGIRA_STORAGE_ROOT || '/app/data/storage';
  const resolvedStorageRoot = path.resolve(storageRoot);
  configureStorageAdapter(new LocalStorageAdapter(resolvedStorageRoot));
}
