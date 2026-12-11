import path from 'path';
import { LocalStorageAdapter } from './local-storage.adapter.js';
import { configureStorageAdapter } from './storage.service.js';
import { envNogy } from '../env/nogy-env.js';

export function initializeStorage(): void {
  const driver = (envNogy(process.env, 'STORAGE_DRIVER') || 'local').toLowerCase();
  if (driver !== 'local') {
    throw new Error(`Unsupported storage driver "${driver}"`);
  }

  const storageRoot = envNogy(process.env, 'STORAGE_ROOT') || '/app/data/storage';
  const resolvedStorageRoot = path.resolve(storageRoot);
  configureStorageAdapter(new LocalStorageAdapter(resolvedStorageRoot));
}
