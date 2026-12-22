import { Prisma, PrismaClient } from '@prisma/client';
import { getEffectiveDatabaseUrl, preloadPersistedConfig } from '../setup/application-config.js';

function prismaLogLevels(): Prisma.LogLevel[] {
  const levels: Prisma.LogLevel[] = ['error'];
  if (process.env.PRISMA_LOG_QUERY === '1' || process.env.PRISMA_LOG_QUERY === 'true') {
    levels.push('query');
  }
  if (process.env.NODE_ENV === 'development') {
    levels.push('warn');
  }
  return levels;
}

let prismaClient: PrismaClient | null = null;

function createPrismaClient(): PrismaClient {
  preloadPersistedConfig();
  const url = getEffectiveDatabaseUrl();
  if (url) {
    process.env.DATABASE_URL = url;
    return new PrismaClient({
      errorFormat: 'minimal',
      datasources: { db: { url } },
      log: prismaLogLevels(),
    });
  }
  return new PrismaClient({ errorFormat: 'minimal', log: prismaLogLevels() });
}

/** Lazily creates Prisma after persisted config / env is available (NGB-031). */
export function getPrismaClient(): PrismaClient {
  if (!prismaClient) {
    prismaClient = createPrismaClient();
  }
  return prismaClient;
}

/** Recreate client after wizard persists DATABASE_URL (same process, no restart). */
export async function resetPrismaClient(): Promise<void> {
  if (prismaClient) {
    await prismaClient.$disconnect();
    prismaClient = null;
  }
}

const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrismaClient();
    const value = Reflect.get(client, prop, client) as unknown;
    if (typeof value === 'function') {
      return (value as (...args: unknown[]) => unknown).bind(client);
    }
    return value;
  },
});

export default prisma;
