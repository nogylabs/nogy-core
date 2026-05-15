import prisma from '../persistence/prisma.js';
import { bootstrapWarmInstance } from '../setup/bootstrap-runner.js';

/** @deprecated Use bootstrap-runner / setup API for cold path. Kept for handbook compatibility. */
export async function bootstrapInstance() {
  console.log('🔍 Checking instance initialization...');

  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
  });

  if (settings?.setupCompleted) {
    console.log('✅ Instance already initialized');
    await bootstrapWarmInstance();
    return;
  }

  if (settings) {
    console.log('⚠️  InstanceSettings exists but setup is not completed — use /api/setup');
    return;
  }

  console.log('⚠️  Instance not initialized — use setup wizard or NOGIRA_SETUP_ADMIN_* env vars');
}
