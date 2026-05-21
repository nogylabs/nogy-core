import 'dotenv/config';
import { Prisma } from '@prisma/client';
import type { DomainEvent } from '@prisma/client';
import prisma from './platform/persistence/prisma.js';
import { sendEmail, isInstanceSmtpOutboundReady } from './platform/email/email.service.js';
import { getFrontendBaseUrl } from './platform/email/frontend-url.js';
import { resolveWorkspaceNotificationEvent } from './domains/notifications/resolvers/workspace-notification.resolver.js';
import { resolveActivityNotificationEvent } from './domains/notifications/resolvers/activity-notification.resolver.js';

/** Default 60s — email pipeline; override via NOTIFICATION_WORKER_POLL_MS (NG-507). */
const POLL_MS = Number(process.env.NOTIFICATION_WORKER_POLL_MS || 60_000);
/** Setup wait uses a shorter interval than job poll. */
const SETUP_POLL_MS = Number(process.env.NOTIFICATION_WORKER_SETUP_POLL_MS || 30_000);
const BATCH = Number(process.env.NOTIFICATION_WORKER_BATCH || 10);

let tickInFlight = false;

type PipelineTestPayload = { toEmail?: string };

type EmailDeliveryPayload = {
  to?: string;
  subject?: string;
  html?: string;
  text?: string;
};

function operatorNotificationsUrl(): string {
  return `${getFrontendBaseUrl()}/settings/notifications`;
}

function logOperatorRunbookLine(context: string): void {
  console.error(
    `[notification-worker] ${context} Configure SMTP and review delivery logs in the UI: ${operatorNotificationsUrl()}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isDatabaseNotReadyError(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    return ['P1001', 'P1002', 'P1017'].includes(e.code);
  }
  if (e instanceof Prisma.PrismaClientInitializationError) {
    const msg = e.message.toLowerCase();
    return (
      msg.includes("can't reach") ||
      msg.includes('connection') ||
      msg.includes('econnrefused') ||
      msg.includes('timed out')
    );
  }
  return false;
}

function isFatalPrismaConnectivityError(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientRustPanicError) {
    return true;
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    return ['P1000', 'P1011'].includes(e.code);
  }
  if (e instanceof Prisma.PrismaClientInitializationError) {
    return !isDatabaseNotReadyError(e);
  }
  return false;
}

async function waitForDatabaseReady(): Promise<void> {
  for (;;) {
    try {
      await prisma.$connect();
      return;
    } catch (e) {
      if (isDatabaseNotReadyError(e)) {
        const message = e instanceof Error ? e.message : String(e);
        console.warn('[notification-worker] database not ready (%s); retrying', message);
        await sleep(SETUP_POLL_MS);
        continue;
      }
      throw e;
    }
  }
}

async function resolveCollaborationEmailPayloads(ev: DomainEvent): Promise<EmailDeliveryPayload[]> {
  if (ev.type.startsWith('WORKSPACE_')) {
    return resolveWorkspaceNotificationEvent(ev);
  }
  if (ev.type.startsWith('ACTIVITY_')) {
    return resolveActivityNotificationEvent(ev);
  }
  return [];
}

async function materializePendingDomainEvents(): Promise<number> {
  const events = await prisma.domainEvent.findMany({
    where: { dispatchStatus: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });

  for (const ev of events) {
    if (ev.workspaceId) {
      const ws = await prisma.workspace.findUnique({
        where: { id: ev.workspaceId },
        select: { lifecycleStatus: true },
      });
      if (ws?.lifecycleStatus === 'ARCHIVED') {
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'DISPATCHED',
            dispatchedAt: new Date(),
            dispatchError: null,
          },
        });
        continue;
      }
    }

    let emailPayload: EmailDeliveryPayload | null = null;

    if (ev.type === 'NOTIFICATION_PIPELINE_TEST') {
      const payload = ev.payload as PipelineTestPayload;
      const toEmail = payload?.toEmail;
      if (!toEmail) {
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'FAILED',
            dispatchError: 'Missing toEmail in payload',
            dispatchedAt: new Date(),
          },
        });
        continue;
      }
      emailPayload = {
        to: toEmail,
        subject: 'NoGira notification pipeline test',
        html: '<p>This is a synthetic NG-096 pipeline test email.</p>',
        text: 'This is a synthetic NG-096 pipeline test email.',
      };
    } else if (ev.type === 'BOARD_SHARED_WITH_USER') {
      const payload = ev.payload as EmailDeliveryPayload;
      if (!payload?.to || !payload?.subject || !payload?.html) {
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'FAILED',
            dispatchError: 'BOARD_SHARED_WITH_USER payload missing to/subject/html',
            dispatchedAt: new Date(),
          },
        });
        continue;
      }
      emailPayload = {
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      };
    } else if (ev.type.startsWith('WORKSPACE_') || ev.type.startsWith('ACTIVITY_')) {
      try {
        const payloads = await resolveCollaborationEmailPayloads(ev);
        await prisma.$transaction(async (tx) => {
          const existingCount = await tx.notificationJob.count({ where: { domainEventId: ev.id } });
          if (existingCount > 0) {
            await tx.domainEvent.update({
              where: { id: ev.id },
              data: { dispatchStatus: 'DISPATCHED', dispatchedAt: new Date(), dispatchError: null },
            });
            return;
          }
          const valid = payloads.filter((p) => p.to && p.subject && p.html);
          if (valid.length === 0) {
            await tx.domainEvent.update({
              where: { id: ev.id },
              data: { dispatchStatus: 'DISPATCHED', dispatchedAt: new Date(), dispatchError: null },
            });
            return;
          }
          for (const p of valid) {
            await tx.notificationJob.create({
              data: {
                type: 'EMAIL_DELIVERY',
                status: 'PENDING',
                domainEventId: ev.id,
                dedupeKey: `materialize-email:${ev.id}:${p.to}`,
                payload: { to: p.to, subject: p.subject, html: p.html, text: p.text ?? '' } as object,
              },
            });
          }
          await tx.domainEvent.update({
            where: { id: ev.id },
            data: { dispatchStatus: 'DISPATCHED', dispatchedAt: new Date(), dispatchError: null },
          });
        });
      } catch (e) {
        console.error('[notification-worker] collaboration materialize failed', ev.id, e);
        const message = e instanceof Error ? e.message : String(e);
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'FAILED',
            dispatchError: message.slice(0, 2000),
            dispatchedAt: new Date(),
          },
        });
      }
      continue;
    } else {
      continue;
    }

    try {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.notificationJob.findFirst({
          where: { domainEventId: ev.id },
        });
        if (existing) {
          await tx.domainEvent.update({
            where: { id: ev.id },
            data: {
              dispatchStatus: 'DISPATCHED',
              dispatchedAt: new Date(),
            },
          });
          return;
        }

        await tx.notificationJob.create({
          data: {
            type: 'EMAIL_DELIVERY',
            status: 'PENDING',
            domainEventId: ev.id,
            dedupeKey: `materialize-email:${ev.id}`,
            payload: emailPayload as object,
          },
        });
        await tx.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'DISPATCHED',
            dispatchedAt: new Date(),
          },
        });
      });
    } catch (e) {
      console.error('[notification-worker] materialize failed for domain event', ev.id, e);
    }
  }
  return events.length;
}

/** EMAIL_DELIVERY: payload is rendered snapshot (subject/html/text) at enqueue time — NG-200 / NG-096. */
async function processEmailDeliveryJob(jobId: string, payload: EmailDeliveryPayload): Promise<void> {
  if (!payload.to || !payload.subject || !payload.html) {
    await prisma.notificationJob.update({
      where: { id: jobId },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        lastError: 'Invalid EMAIL_DELIVERY payload',
      },
    });
    return;
  }

  if (!(await isInstanceSmtpOutboundReady())) {
    await prisma.notificationJob.update({
      where: { id: jobId },
      data: {
        status: 'DONE',
        completedAt: new Date(),
        lastError: 'SKIPPED: outbound SMTP disabled or incomplete; no email sent.',
      },
    });
    return;
  }

  try {
    const ok = await sendEmail({
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text ?? '',
    });
    await prisma.notificationJob.update({
      where: { id: jobId },
      data: {
        status: ok ? 'DONE' : 'FAILED',
        completedAt: new Date(),
        lastError: ok ? null : 'sendEmail returned false',
      },
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    await prisma.notificationJob.update({
      where: { id: jobId },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        lastError: message,
      },
    });
  }
}

async function processPendingJobs(): Promise<number> {
  const now = new Date();
  const jobs = await prisma.notificationJob.findMany({
    where: {
      status: 'PENDING',
      availableAt: { lte: now },
    },
    orderBy: { availableAt: 'asc' },
    take: BATCH,
  });

  for (const job of jobs) {
    const claimed = await prisma.notificationJob.updateMany({
      where: { id: job.id, status: 'PENDING' },
      data: {
        status: 'PROCESSING',
        startedAt: new Date(),
        attempts: { increment: 1 },
      },
    });
    if (claimed.count === 0) {
      continue;
    }

    switch (job.type) {
      case 'EMAIL_DELIVERY':
        await processEmailDeliveryJob(job.id, job.payload as EmailDeliveryPayload);
        break;
    }
  }
  return jobs.length;
}

async function tick(): Promise<{ eventsBatch: number; jobsBatch: number }> {
  const eventsBatch = await materializePendingDomainEvents();
  const jobsBatch = await processPendingJobs();
  return { eventsBatch, jobsBatch };
}

async function runTick(): Promise<void> {
  if (tickInFlight) {
    return;
  }
  tickInFlight = true;
  const startedAt = Date.now();
  try {
    const { eventsBatch, jobsBatch } = await tick();
    if (eventsBatch > 0 || jobsBatch > 0) {
      const mem = process.memoryUsage();
      console.log(
        '[notification-worker] tick done durationMs=%d eventsBatch=%d jobsBatch=%d rss=%d heapUsed=%d',
        Date.now() - startedAt,
        eventsBatch,
        jobsBatch,
        mem.rss,
        mem.heapUsed,
      );
    }
  } finally {
    tickInFlight = false;
  }
}

async function waitForInstanceInitialized(): Promise<void> {
  const { getSetupStatus } = await import('./platform/setup/setup-status.service.js');
  for (;;) {
    try {
      const status = await getSetupStatus();
      if (status.state === 'INITIALIZED') {
        return;
      }
      console.log(
        '[notification-worker] waiting for instance setup (state=%s) — idle until INITIALIZED',
        status.state,
      );
    } catch (e) {
      console.warn('[notification-worker] setup status check failed:', e);
    }
    await sleep(SETUP_POLL_MS);
  }
}

async function main(): Promise<void> {
  await waitForDatabaseReady();
  await waitForInstanceInitialized();
  const smtpReady = await isInstanceSmtpOutboundReady();
  if (!smtpReady) {
    console.warn(
      '[notification-worker] Outbound SMTP is disabled or incomplete; poll loop will materialize domain events and drain email jobs without sending until SMTP is configured.',
    );
    logOperatorRunbookLine('Outbound SMTP is not configured; jobs are skipped (no send) until fixed.');
  }
  console.log('[notification-worker] starting (poll ms=%s batch=%s)', POLL_MS, BATCH);
  for (;;) {
    try {
      await runTick();
    } catch (e) {
      console.error('[notification-worker] tick error', e);
      if (isFatalPrismaConnectivityError(e)) {
        logOperatorRunbookLine('Database connection error.');
        process.exit(1);
      }
    }
    await sleep(POLL_MS);
  }
}

main().catch((e) => {
  console.error('[notification-worker] fatal', e);
  logOperatorRunbookLine('Worker failed before entering poll loop.');
  process.exit(1);
});
