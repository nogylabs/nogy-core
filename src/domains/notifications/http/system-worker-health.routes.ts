import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import { classifyMode, type HeartbeatRow, type WorkerHealthStatus } from '../worker-health-status.js';

const router = Router();
const RETENTION_MS = 24 * 60 * 60 * 1000;
const KNOWN_MODES = ['email', 'notification'] as const;

function staleMs(): number {
  const value = Number(process.env.WORKER_STALE_MS || 45_000);
  return Number.isFinite(value) && value >= 5_000 ? value : 45_000;
}

function legacyAgeMs(): number {
  const value = Number(process.env.LEGACY_PROCESSING_MAX_AGE_MS || 60_000);
  return Number.isFinite(value) && value >= 0 ? value : 60_000;
}

function requiredModes(): Set<string> {
  const raw = process.env.WORKER_REQUIRED_MODES || 'email,notification';
  return new Set(raw.split(',').map((part) => part.trim()).filter(Boolean));
}

function clip(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.slice(0, 200);
}

router.get('/', authenticateToken, requireSystemAdmin, async (_req, res) => {
  const now = new Date();
  const stale = staleMs();
  const legacyBefore = new Date(now.getTime() - legacyAgeMs());
  const required = requiredModes();

  await prisma.workerHeartbeat.deleteMany({
    where: { lastHeartbeatAt: { lt: new Date(now.getTime() - RETENTION_MS) } },
  });

  const heartbeats = await prisma.workerHeartbeat.findMany({
    orderBy: { lastHeartbeatAt: 'desc' },
    take: 50,
    select: {
      instanceId: true,
      modes: true,
      version: true,
      lastHeartbeatAt: true,
      lastQueueError: true,
    },
  });

  const rows: HeartbeatRow[] = heartbeats.map((row) => ({
    instanceId: row.instanceId,
    modes: row.modes,
    lastHeartbeatAt: row.lastHeartbeatAt,
    lastQueueError: row.lastQueueError,
  }));

  const modes: { mode: string; status: WorkerHealthStatus }[] = [
    ...KNOWN_MODES.map((mode) => ({ mode, status: classifyMode(mode, rows, required, now.getTime(), stale) })),
    ...['automation', 'maintenance', 'integration'].map((mode) => ({
      mode,
      status: classifyMode(mode, rows, required, now.getTime(), stale),
    })),
  ];

  const [pending, retrying, processing, expiredLeases, failed, oldest] = await Promise.all([
    prisma.notificationJob.count({ where: { status: 'PENDING', availableAt: { lte: now } } }),
    prisma.notificationJob.count({ where: { status: 'PENDING', availableAt: { gt: now } } }),
    prisma.notificationJob.count({ where: { status: 'PROCESSING', leaseExpiresAt: { gt: now } } }),
    prisma.notificationJob.count({
      where: {
        status: 'PROCESSING',
        OR: [{ leaseExpiresAt: { lt: now } }, { leaseOwner: null, startedAt: { lt: legacyBefore } }],
      },
    }),
    prisma.notificationJob.count({ where: { status: 'FAILED' } }),
    prisma.notificationJob.findFirst({
      where: { status: 'PENDING', availableAt: { lte: now } },
      orderBy: { availableAt: 'asc' },
      select: { availableAt: true },
    }),
  ]);

  const recentFailures = await prisma.notificationJob.findMany({
    where: { status: 'FAILED' },
    orderBy: { completedAt: 'desc' },
    take: 20,
    select: { id: true, lastError: true, completedAt: true },
  });

  const email = modes.find((item) => item.mode === 'email');
  const oldestPendingAgeMs = oldest ? now.getTime() - oldest.availableAt.getTime() : null;

  return res.json({
    success: true,
    staleMs: stale,
    modes,
    queue: {
      pending,
      retrying,
      processing,
      expiredLeases,
      failed,
      oldestPendingAgeMs,
      waitingForWorker: pending > 0 && email?.status !== 'online',
    },
    instances: heartbeats.map((row) => ({
      instanceId: row.instanceId,
      modes: row.modes.split(',').map((part) => part.trim()).filter(Boolean),
      version: row.version,
      lastHeartbeatAt: row.lastHeartbeatAt.toISOString(),
      lastQueueError: clip(row.lastQueueError),
    })),
    recentFailures: recentFailures.map((row) => ({
      id: row.id,
      lastError: clip(row.lastError),
      completedAt: row.completedAt?.toISOString() ?? null,
    })),
  });
});

export default router;
