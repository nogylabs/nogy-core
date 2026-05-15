import { execSync } from 'child_process';

const MAX_ATTEMPTS = 10;
const RETRY_DELAY_MS = 2000;

function isTransientMigrateError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /P1001|Can't reach database|ECONNREFUSED|ETIMEDOUT/i.test(msg);
}

export function runPrismaMigrateDeploy(databaseUrl?: string): void {
  const url = databaseUrl?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL is required for migrate deploy');
  }
  const env = { ...process.env, DATABASE_URL: url };
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env,
  });
  execSync('npx prisma generate', {
    stdio: 'inherit',
    env,
  });
}

export async function runPrismaMigrateDeployWithRetry(databaseUrl: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      runPrismaMigrateDeploy(databaseUrl);
      return;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS && isTransientMigrateError(error)) {
        console.warn(
          `[setup] migrate deploy attempt ${attempt}/${MAX_ATTEMPTS} failed, retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}
