import { createPrismaForUrl } from './prisma-for-url.js';

/** True when migrate deploy has been applied (InstanceSettings table exists). */
export async function isDatabaseSchemaMigrated(databaseUrl: string): Promise<boolean> {
  const client = createPrismaForUrl(databaseUrl);
  try {
    const rows = await client.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'InstanceSettings'
      ) AS "exists"
    `;
    return Boolean(rows[0]?.exists);
  } finally {
    await client.$disconnect();
  }
}
