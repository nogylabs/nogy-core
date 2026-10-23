import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {
  authenticateToken,
  requireAdminOrSystemAdmin,
  requireSystemAdmin,
} from '../../../platform/auth/auth-middleware.js';

const router = Router();

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function parsePage(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

function parsePageSize(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(Math.floor(n), MAX_PAGE_SIZE);
}

/** GET /api/system/notifications/jobs — paginated listing (ADMIN read-only, SYSTEM_ADMIN full). */
router.get('/jobs', authenticateToken, requireAdminOrSystemAdmin, async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const pageSize = parsePageSize(req.query.pageSize);
    const statusFilter =
      typeof req.query.status === 'string' && ['PENDING', 'PROCESSING', 'DONE', 'FAILED'].includes(req.query.status)
        ? (req.query.status as 'PENDING' | 'PROCESSING' | 'DONE' | 'FAILED')
        : undefined;

    const where = statusFilter ? { status: statusFilter } : {};

    const [total, rows] = await Promise.all([
      prisma.notificationJob.count({ where }),
      prisma.notificationJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          domainEvent: { select: { id: true, type: true } },
        },
      }),
    ]);

    const jobs = rows.map((j) => {
      const payload = j.payload as { to?: string; subject?: string; smtpMessageId?: string };
      return {
        id: j.id,
        type: j.type,
        status: j.status,
        attempts: j.attempts,
        domainEventId: j.domainEventId,
        domainEventType: j.domainEvent?.type ?? null,
        createdAt: j.createdAt.toISOString(),
        completedAt: j.completedAt?.toISOString() ?? null,
        lastError: j.lastError,
        smtpMessageId: typeof payload?.smtpMessageId === 'string' ? payload.smtpMessageId : null,
        recipientPreview: typeof payload?.to === 'string' ? payload.to : '',
        subjectPreview: typeof payload?.subject === 'string' ? payload.subject.slice(0, 80) : '',
      };
    });

    return res.json({ jobs, page, pageSize, total });
  } catch (e) {
    console.error('[system-notification-jobs] list failed', e);
    return res.status(500).json({ success: false, error: 'Failed to list notification jobs' });
  }
});

/** POST /api/system/notifications/jobs/:id/retry — new PENDING job row (SYSTEM_ADMIN only). */
router.post('/jobs/:id/retry', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.notificationJob.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    if (existing.status !== 'FAILED') {
      return res.status(400).json({
        success: false,
        error: 'Only FAILED jobs can be manually retried in MVP0',
      });
    }

    const dedupeKey = `manual-retry:${existing.id}:${Date.now()}`;
    const created = await prisma.notificationJob.create({
      data: {
        type: 'EMAIL_DELIVERY',
        status: 'PENDING',
        domainEventId: existing.domainEventId,
        dedupeKey,
        payload: existing.payload as object,
        availableAt: new Date(),
      },
    });

    return res.json({ success: true, jobId: created.id });
  } catch (e) {
    console.error('[system-notification-jobs] retry failed', e);
    return res.status(500).json({ success: false, error: 'Failed to retry job' });
  }
});

/** DELETE /api/system/notifications/jobs/:id — one delivery job (SYSTEM_ADMIN only). */
router.delete('/jobs/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const existing = await prisma.notificationJob.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    await prisma.notificationJob.delete({ where: { id: existing.id } });
    return res.json({ success: true });
  } catch (e) {
    console.error('[system-notification-jobs] delete one failed', e);
    return res.status(500).json({ success: false, error: 'Failed to delete job' });
  }
});

/** DELETE /api/system/notifications/jobs?scope=all|failed — hard delete (SYSTEM_ADMIN only). */
router.delete('/jobs', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
    if (scope !== 'all' && scope !== 'failed') {
      return res.status(400).json({ success: false, error: 'Query scope must be "all" or "failed"' });
    }

    const result =
      scope === 'failed'
        ? await prisma.notificationJob.deleteMany({ where: { status: 'FAILED' } })
        : await prisma.notificationJob.deleteMany({});

    return res.json({ success: true, deletedCount: result.count });
  } catch (e) {
    console.error('[system-notification-jobs] delete failed', e);
    return res.status(500).json({ success: false, error: 'Failed to delete jobs' });
  }
});

export default router;
