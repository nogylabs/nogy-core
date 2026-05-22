/**
 * NG-508 / NG-510 — minimal InstanceSettings reads (no logoData / full row).
 */
import prisma from '../persistence/prisma.js';
import type { SetupStatusPayload } from './setup-lifecycle.js';
import { resolveSetupStatus } from './setup-status.service.js';

export async function isInstanceInitialized(): Promise<boolean> {
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { setupCompleted: true },
  });
  return settings?.setupCompleted === true;
}

/** Bootstrap gate + health fallback — never loads full InstanceSettings row. */
export async function getSetupStatusLite(): Promise<SetupStatusPayload> {
  return resolveSetupStatus();
}
