import 'dotenv/config';
import { Prisma } from '@prisma/client';
import type { DomainEvent } from '@prisma/client';
import prisma from './platform/persistence/prisma.js';
import { sendEmail, isInstanceSmtpOutboundReady } from './platform/email/email.service.js';
import { getFrontendBaseUrl } from './platform/email/frontend-url.js';
import { escapeHtml } from './platform/email/templates/html-escape.js';
import { confirmationMarkdownToEmailHtml, confirmationPlainText } from './platform/email/confirmation-markdown.js';
import {
  composeCollaborationNotificationEmail,
  loadCollaborationEmailBranding,
} from './domains/notifications/collaboration-notification-email.js';
import { resolveWorkspaceNotificationEvent } from './domains/notifications/resolvers/workspace-notification.resolver.js';
import { resolveActivityNotificationEvent } from './domains/notifications/resolvers/activity-notification.resolver.js';
import { resolveUserMentionedNotificationEvent } from './domains/notifications/resolvers/user-mentioned-notification.resolver.js';
import { resolveSprintNotificationEvent } from './domains/notifications/sprint-notification.resolver.js';
import {
  unhandledEventDispatchError,
  workerHandlesDomainEventType,
} from './domains/notifications/worker-event-disposition.js';
import { applyTagActivityReference } from './domains/relationships/tag-activity-reference.service.js';
import type { MentionSourceKind } from './domains/notifications/mention-notification-emitters.js';
import { isInstanceInitialized } from './platform/setup/setup-status-lite.js';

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
  fullLink?: string;
  smtpMessageId?: string;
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

async function resolveCollaborationEmailPayloads(ev: DomainEvent): Promise<{
  payloads: EmailDeliveryPayload[];
  emptyReason: string | null;
}> {
  if (ev.type.startsWith('WORKSPACE_')) {
    const payloads = await resolveWorkspaceNotificationEvent(ev);
    return { payloads, emptyReason: payloads.length === 0 ? 'No recipients configured' : null };
  }
  if (ev.type === 'USER_MENTIONED') {
    const resolved = await resolveUserMentionedNotificationEvent(ev);
    return { payloads: resolved.payloads, emptyReason: resolved.emptyReason };
  }
  if (ev.type.startsWith('ACTIVITY_')) {
    const resolved = await resolveActivityNotificationEvent(ev);
    return { payloads: resolved.payloads, emptyReason: resolved.emptyReason };
  }
  if (ev.type.startsWith('SPRINT_')) {
    const resolved = await resolveSprintNotificationEvent(ev);
    return { payloads: resolved.payloads, emptyReason: resolved.emptyReason };
  }
  return { payloads: [], emptyReason: null };
}

async function materializePendingDomainEvents(): Promise<number> {
  const events = await prisma.domainEvent.findMany({
    where: { dispatchStatus: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });

  for (const ev of events) {
    try {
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

    if (!workerHandlesDomainEventType(ev.type)) {
      console.warn(JSON.stringify({
        level: 'WARN',
        event: 'notification.event.unhandled',
        eventId: ev.id,
        eventType: ev.type,
        action: 'SKIPPED',
        reason: 'NO_HANDLER',
      }));
      await prisma.domainEvent.update({
        where: { id: ev.id },
        data: {
          dispatchStatus: 'DISPATCHED',
          dispatchError: unhandledEventDispatchError(ev.type),
          dispatchedAt: new Date(),
        },
      });
      continue;
    }

    // NG-788-P4 — durable TAG_ACTIVITY_REFERENCE intents (idempotent create-if-absent)
    if (ev.type === 'TAG_ACTIVITY_REFERENCE') {
      try {
        const payload = (ev.payload ?? {}) as {
          sourceKind?: MentionSourceKind;
          sourceId?: string;
          parentActivityId?: string | null;
          targetActivityId?: string;
          actorUserId?: string;
        };
        if (!payload.sourceKind || !payload.sourceId || !payload.targetActivityId || !payload.actorUserId) {
          await prisma.domainEvent.update({
            where: { id: ev.id },
            data: {
              dispatchStatus: 'FAILED',
              dispatchError: 'TAG_ACTIVITY_REFERENCE payload incomplete',
              dispatchedAt: new Date(),
            },
          });
          continue;
        }
        const result = await applyTagActivityReference({
          sourceKind: payload.sourceKind,
          sourceId: payload.sourceId,
          parentActivityId: payload.parentActivityId,
          targetActivityId: payload.targetActivityId,
          actorUserId: payload.actorUserId,
        });
        const terminal =
          result.status === 'permission_denied' ||
          result.status === 'invalid' ||
          result.status === 'not_found' ||
          result.status === 'skipped_self' ||
          result.status === 'skipped_other_edge' ||
          result.status === 'already_exists' ||
          result.status === 'created';
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: terminal ? 'DISPATCHED' : 'FAILED',
            dispatchError: terminal ? `tag_ref:${result.status}` : 'tag_ref:unexpected',
            dispatchedAt: new Date(),
          },
        });
      } catch (e) {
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
        subject: `${(await loadCollaborationEmailBranding()).productName} notification pipeline test`,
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
    } else if (ev.type === 'FORM_SUBMISSION_CONFIRMATION') {
      const payload = ev.payload as EmailDeliveryPayload;
      const text = payload?.text?.trim() ?? '';
      const fullLink = payload?.fullLink?.trim() ?? '';
      if (!payload?.to || !payload?.subject || !text || !ev.workspaceId) {
        await prisma.domainEvent.update({
          where: { id: ev.id },
          data: {
            dispatchStatus: 'FAILED',
            dispatchError: 'FORM_SUBMISSION_CONFIRMATION payload missing to, subject, or text',
            dispatchedAt: new Date(),
          },
        });
        continue;
      }
      const canOpen = fullLink ? await recipientCanOpenWorkspace(payload.to, ev.workspaceId) : false;
      const resolved = text.split('{{fullLink}}').join(canOpen ? fullLink : '');
      const plain = confirmationPlainText(resolved);
      const branding = await loadCollaborationEmailBranding();
      const composed = composeCollaborationNotificationEmail(branding, {
        documentTitle: escapeHtml(payload.subject),
        preheader: escapeHtml(plain).slice(0, 140),
        subject: payload.subject,
        headline: 'Request received',
        introParagraphs: [plain],
        introInnerHtml: confirmationMarkdownToEmailHtml(resolved),
        ...(canOpen ? { primaryCta: { label: 'View request', href: fullLink } } : {}),
        disclaimerText: `You are receiving this email because you submitted a form on ${branding.productName}.`,
      });
      emailPayload = {
        to: payload.to,
        subject: composed.subject,
        html: composed.html,
        text: composed.text,
      };
    } else if (
      ev.type.startsWith('WORKSPACE_') ||
      ev.type.startsWith('ACTIVITY_') ||
      ev.type.startsWith('SPRINT_') ||
      ev.type === 'USER_MENTIONED'
    ) {
      try {
        const { payloads, emptyReason } = await resolveCollaborationEmailPayloads(ev);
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
              data: {
                dispatchStatus: 'DISPATCHED',
                dispatchedAt: new Date(),
                dispatchError: emptyReason ?? 'No recipients configured',
              },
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
    } catch (e) {
      console.error('[notification-worker] event failed', ev.id, ev.type, e);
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
        status: 'FAILED',
        completedAt: new Date(),
        lastError: 'SKIPPED: outbound SMTP disabled or incomplete; no email sent.',
      },
    });
    return;
  }

  try {
    const result = await sendEmail({
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text ?? '',
    });
    const sent = result.sent && result.accepted.length > 0;
    await prisma.notificationJob.update({
      where: { id: jobId },
      data: {
        status: sent ? 'DONE' : 'FAILED',
        completedAt: new Date(),
        lastError: sent ? null : 'SMTP accepted no recipients',
        payload: {
          ...payload,
          smtpMessageId: result.messageId,
        } as object,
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
  for (;;) {
    try {
      if (await isInstanceInitialized()) {
        return;
      }
      console.log(
        '[notification-worker] waiting for instance setup — idle until INITIALIZED',
      );
    } catch (e) {
      console.warn('[notification-worker] setup status check failed:', e);
    }
    await sleep(SETUP_POLL_MS);
  }
}

async function recipientCanOpenWorkspace(email: string, workspaceId: string): Promise<boolean> {
  const normalized = email.trim();
  if (!normalized) return false;
  const user = await prisma.user.findFirst({
    where: { email: { equals: normalized, mode: 'insensitive' } },
    select: { id: true, globalRole: true },
  });
  if (!user) return false;
  if (user.globalRole === 'SYSTEM_ADMIN') return true;
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true },
  });
  if (workspace?.ownerUserId === user.id) return true;
  const membership = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
    select: { id: true },
  });
  return Boolean(membership);
}

async function repairSkippedDeliveries(): Promise<void> {
  await prisma.notificationJob.updateMany({
    where: { status: 'DONE', lastError: { startsWith: 'SKIPPED:' } },
    data: { status: 'FAILED' },
  });
}

async function main(): Promise<void> {
  await waitForDatabaseReady();
  await waitForInstanceInitialized();
  await repairSkippedDeliveries();
  const smtpReady = await isInstanceSmtpOutboundReady();
  if (smtpReady) {
    console.log('[notification-worker] outbound SMTP ready');
  } else {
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
