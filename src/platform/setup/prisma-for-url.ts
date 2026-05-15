import { PrismaClient } from '@prisma/client';

export function createPrismaForUrl(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: databaseUrl } },
    log: ['error'],
  });
}

export async function testDatabaseConnection(databaseUrl: string): Promise<void> {
  const client = createPrismaForUrl(databaseUrl);
  try {
    await client.$queryRaw`SELECT 1`;
  } finally {
    await client.$disconnect();
  }
}
