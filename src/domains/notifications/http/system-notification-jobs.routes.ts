import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {
  authenticateToken,
  requireAdminOrSystemAdmin,
  requireSystemAdmin,
} from '../../../platform/auth/auth-middleware.js';

const router = Router();

const DEFAULT_PAGE_SIZE = 50;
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

    const [total, pendingEventCount, rows, grouped] = await Promise.all([
      prisma.notificationJob.count({ where }),
      prisma.domainEvent.count({ where: { dispatchStatus: 'PENDING' } }),
      prisma.notificationJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          domainEvent: { select: { id: true, type: true } },
        },
      }),
      prisma.notificationJob.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
    ]);

    const statusCounts = {
      ALL: 0,
      PENDING: 0,
      PROCESSING: 0,
      DONE: 0,
      FAILED: 0,
    };
    for (const row of grouped) {
      const n = row._count._all;
      statusCounts.ALL += n;
      if (row.status === 'PENDING') statusCounts.PENDING = n;
      else if (row.status === 'PROCESSING') statusCounts.PROCESSING = n;
      else if (row.status === 'DONE') statusCounts.DONE = n;
      else if (row.status === 'FAILED') statusCounts.FAILED = n;
    }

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

    return res.json({ jobs, page, pageSize, total, pendingEventCount, statusCounts });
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

/** POST /api/system/notifications/jobs/bulk-delete — delete the selected job ids. */
router.post('/jobs/bulk-delete', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id: unknown) => typeof id === 'string' && id.length > 0) : [];
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: 'ids must list at least one job' });
    }
    const result = await prisma.notificationJob.deleteMany({ where: { id: { in: ids } } });
    return res.json({ success: true, deletedCount: result.count });
  } catch (e) {
    console.error('[system-notification-jobs] bulk delete failed', e);
    return res.status(500).json({ success: false, error: 'Failed to delete selected jobs' });
  }
});

/** DELETE /api/system/notifications/jobs?scope=all|failed|sent|unsent */
router.delete('/jobs', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
    if (scope !== 'all' && scope !== 'failed' && scope !== 'sent' && scope !== 'unsent') {
      return res.status(400).json({ success: false, error: 'Query scope must be "all", "failed", "sent", or "unsent"' });
    }

    if (scope === 'unsent') {
      const pendingEvents = await prisma.domainEvent.findMany({
        where: { dispatchStatus: 'PENDING' },
        select: { id: true },
      });
      const eventIds = pendingEvents.map((row) => row.id);
      const jobs = await prisma.notificationJob.deleteMany({
        where: {
          OR: [
            { status: 'PENDING' },
            ...(eventIds.length > 0 ? [{ domainEventId: { in: eventIds } }] : []),
          ],
        },
      });
      const events = await prisma.domainEvent.deleteMany({ where: { dispatchStatus: 'PENDING' } });
      return res.json({ success: true, deletedCount: jobs.count + events.count, deletedJobs: jobs.count, deletedEvents: events.count });
    }

    const result = await prisma.notificationJob.deleteMany({
      where:
        scope === 'failed'
          ? { status: 'FAILED' }
          : scope === 'sent'
            ? { status: { in: ['DONE', 'FAILED'] } }
            : {},
    });

    return res.json({ success: true, deletedCount: result.count });
  } catch (e) {
    console.error('[system-notification-jobs] delete failed', e);
    return res.status(500).json({ success: false, error: 'Failed to delete jobs' });
  }
});

export default router;
