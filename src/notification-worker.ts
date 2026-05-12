import 'dotenv/config';
import prisma from './platform/persistence/prisma.js';
import { sendEmail } from './platform/email/email.service.js';

const POLL_MS = Number(process.env.NOTIFICATION_WORKER_POLL_MS || 2000);
const BATCH = Number(process.env.NOTIFICATION_WORKER_BATCH || 10);

type PipelineTestPayload = { toEmail?: string };

type EmailDeliveryPayload = {
  to?: string;
  subject?: string;
  html?: string;
  text?: string;
};

async function materializePendingDomainEvents(): Promise<void> {
  const events = await prisma.domainEvent.findMany({
    where: { dispatchStatus: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });

  for (const ev of events) {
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

async function processPendingJobs(): Promise<void> {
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
}

async function tick(): Promise<void> {
  await materializePendingDomainEvents();
  await processPendingJobs();
}

async function main(): Promise<void> {
  console.log('[notification-worker] starting (poll ms=%s batch=%s)', POLL_MS, BATCH);
  for (;;) {
    try {
      await tick();
    } catch (e) {
      console.error('[notification-worker] tick error', e);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((e) => {
  console.error('[notification-worker] fatal', e);
  process.exit(1);
});
