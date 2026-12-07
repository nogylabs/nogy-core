import type { DomainEvent } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getFrontendBaseUrl } from '../../../platform/email/frontend-url.js';
import { htmlStrong } from '../../../platform/email/templates/html-escape.js';
import { EMAIL_TEXT } from '../../../platform/email/templates/partials/email-styles.js';
import {
  composeCollaborationNotificationEmail,
  loadCollaborationEmailBranding,
  type CollaborationEmailComposeParams,
} from '../collaboration-notification-email.js';
import { getNotificationRecipientEnabled } from '../notification-effective-rules.js';

export type CollaborationEmailPayload = { to: string; subject: string; html: string; text: string };

export type ActivityNotificationResolution = {
  payloads: CollaborationEmailPayload[];
  emptyReason: string | null;
};

const NO_RECIPIENTS = 'No recipients configured';
const ACTOR_EXCLUDED = 'No recipients after the actor was excluded';

const P_BODY = `margin:0 0 16px 0;font-size:16px;line-height:24px;color:${EMAIL_TEXT};`;

const ACTIVITY_MAIL_EVENT_LABEL: Record<string, string> = {
  ACTIVITY_CREATED: 'Activity created',
  ACTIVITY_DELETED: 'Activity deleted',
  ACTIVITY_ASSIGNED: 'Assignee updated',
  ACTIVITY_COMMENTED: 'New comment',
  ACTIVITY_STATUS_CHANGE: 'Status changed',
  ACTIVITY_COMPLETED: 'Activity completed',
  ACTIVITY_ATTACHMENT_ADDED: 'Attachment added',
};

async function memberUserIds(workspaceId: string): Promise<string[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId, role: 'MEMBER' },
    select: { userId: true },
  });
  return rows.map((r: { userId: string }) => r.userId);
}

async function managerUserIds(workspaceId: string): Promise<string[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId, role: 'MANAGER' },
    select: { userId: true },
  });
  return rows.map((r: { userId: string }) => r.userId);
}

async function userDisplayNameByIds(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: uniq } },
    select: { id: true, fullName: true, email: true },
  });
  const m = new Map<string, string>();
  for (const r of rows) {
    m.set(r.id, (r.fullName && r.fullName.trim()) || r.email || r.id);
  }
  return m;
}

function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
}

function str(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  return typeof v === 'string' ? v : '';
}

function activityLeadHtml(activityKey: string, summary: string): string {
  const k = activityKey.trim() || '?';
  const s = (summary || activityKey || 'Activity').trim() || '?';
  return `<p style="${P_BODY}">${htmlStrong(k)} — ${htmlStrong(s)}</p>`;
}

const STRIP_ACTOR_FROM_FINAL = new Set([
  'ACTIVITY_CREATED',
  'ACTIVITY_DELETED',
  'ACTIVITY_ASSIGNED',
  'ACTIVITY_COMMENTED',
  'ACTIVITY_STATUS_CHANGE',
  'ACTIVITY_COMPLETED',
  'ACTIVITY_ATTACHMENT_ADDED',
]);

export async function resolveActivityNotificationEvent(ev: DomainEvent): Promise<ActivityNotificationResolution> {
  if (!ev.workspaceId) return { payloads: [], emptyReason: NO_RECIPIENTS };
  const workspaceId = ev.workspaceId;
  const isEnabled = await getNotificationRecipientEnabled(workspaceId);
  const p = asRecord(ev.payload);
  const activityKey = str(p, 'key');
  const summary = str(p, 'summary');
  const reporterId = str(p, 'reporterId');
  const assigneeId = str(p, 'assigneeId');
  const base = getFrontendBaseUrl();
  const activityUrl = activityKey
    ? `${base}/workspaces/${workspaceId}/activities/${encodeURIComponent(activityKey)}`
    : `${base}/workspaces/${workspaceId}/activities`;

  const activityId = str(p, 'activityId');
  const [workspaceRow, activityRow] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { name: true },
    }),
    activityId
      ? prisma.activity.findUnique({
          where: { id: activityId },
          select: { activityType: { select: { name: true, key: true } } },
        })
      : Promise.resolve(null),
  ]);
  const workspaceName = workspaceRow?.name?.trim() || 'Workspace';
  const activityTypeLabel =
    activityRow?.activityType?.name?.trim() ||
    activityRow?.activityType?.key?.trim() ||
    'Activity';

  const recipientIds = new Set<string>();

  const addReporter = () => {
    if (reporterId && isEnabled(ev.type, 'reporter')) recipientIds.add(reporterId);
  };
  const addAssignee = () => {
    if (assigneeId && isEnabled(ev.type, 'assignee')) recipientIds.add(assigneeId);
  };
  const addMembers = async () => {
    if (!isEnabled(ev.type, 'members')) return;
    for (const uid of await memberUserIds(workspaceId)) {
      recipientIds.add(uid);
    }
  };
  const addManagers = async () => {
    if (!isEnabled(ev.type, 'managers')) return;
    for (const uid of await managerUserIds(workspaceId)) {
      recipientIds.add(uid);
    }
  };

  const eventLabel = ACTIVITY_MAIL_EVENT_LABEL[ev.type] ?? 'Activity notification';
  const keyPart = activityKey.trim() || 'Activity';
  const summaryLine = summary || activityKey || 'Activity';

  let compose: CollaborationEmailComposeParams | null = null;

  switch (ev.type) {
    case 'ACTIVITY_CREATED':
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      {
        const subject = `${keyPart} ${eventLabel}`;
        const k = activityKey.trim() || '?';
        const sum = (summary || activityKey || 'Activity').trim() || '?';
        const createdSentence = `The ${k} — ${sum} (${activityTypeLabel}) has been created in ${workspaceName}.`;
        const introInnerHtml = `<p style="${P_BODY}">The ${htmlStrong(k)} — ${htmlStrong(sum)} (${htmlStrong(activityTypeLabel)}) has been created in ${htmlStrong(workspaceName)}.</p>`;
        compose = {
          documentTitle: subject,
          preheader: subject,
          subject,
          headline: eventLabel,
          introParagraphs: [createdSentence],
          introInnerHtml,
          primaryCta: { label: 'View activity', href: activityUrl },
        };
      }
      break;
    case 'ACTIVITY_DELETED':
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      {
        const subject = `${keyPart} ${eventLabel}`;
        const introInnerHtml =
          activityLeadHtml(activityKey, summary) +
          `<p style="${P_BODY}">This activity was removed from ${htmlStrong(workspaceName)}.</p>`;
        compose = {
          documentTitle: subject,
          preheader: subject,
          subject,
          headline: eventLabel,
          introParagraphs: [`${keyPart} — ${summaryLine}`, `This activity was removed from ${workspaceName}.`],
          introInnerHtml,
          primaryCta: { label: 'View workspace activities', href: activityUrl },
        };
      }
      break;
    case 'ACTIVITY_ASSIGNED': {
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      const prev = str(p, 'previousAssigneeId');
      const subject = `${keyPart} ${eventLabel}`;
      let extraHtml = `<p style="${P_BODY}">The assignee for this activity was updated in ${htmlStrong(workspaceName)}.</p>`;
      const textLines = [`${keyPart} — ${summaryLine}`, `The assignee for this activity was updated in ${workspaceName}.`];
      if (prev) {
        const prevNames = await userDisplayNameByIds([prev]);
        const prevName = prevNames.get(prev) ?? prev;
        extraHtml += `<p style="${P_BODY}">Previous assignee: ${htmlStrong(prevName)}.</p>`;
        textLines.push(`Previous assignee: ${prevName}`);
      }
      const introInnerHtml = activityLeadHtml(activityKey, summary) + extraHtml;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: eventLabel,
        introParagraphs: textLines,
        introInnerHtml,
        primaryCta: { label: 'View activity', href: activityUrl },
      };
      break;
    }
    case 'ACTIVITY_COMMENTED': {
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      const preview = str(p, 'commentPreview');
      const subject = `${keyPart} ${eventLabel}`;
      let inner = activityLeadHtml(activityKey, summary) + `<p style="${P_BODY}">A new comment was added on this activity in ${htmlStrong(workspaceName)}.</p>`;
      const textLines = [`${keyPart} — ${summaryLine}`, `A new comment was added on this activity in ${workspaceName}.`];
      if (preview) {
        inner += `<p style="${P_BODY}">Preview: ${htmlStrong(preview)}</p>`;
        textLines.push(`Preview: ${preview}`);
      }
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: eventLabel,
        introParagraphs: textLines,
        introInnerHtml: inner,
        primaryCta: { label: 'View activity', href: activityUrl },
      };
      break;
    }
    case 'ACTIVITY_STATUS_CHANGE': {
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      const fromName = str(p, 'fromStatusName');
      const toName = str(p, 'toStatusName');
      const subject = `${keyPart} ${eventLabel}`;
      const introInnerHtml =
        activityLeadHtml(activityKey, summary) +
        `<p style="${P_BODY}">Status moved from ${htmlStrong(fromName || '?')} to ${htmlStrong(toName || '?')} in ${htmlStrong(workspaceName)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: eventLabel,
        introParagraphs: [`${keyPart} — ${summaryLine}`, `Status moved from ${fromName || '?'} to ${toName || '?'} in ${workspaceName}.`],
        introInnerHtml,
        primaryCta: { label: 'View activity', href: activityUrl },
      };
      break;
    }
    case 'ACTIVITY_COMPLETED': {
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      const subject = `${keyPart} ${eventLabel}`;
      const introInnerHtml =
        activityLeadHtml(activityKey, summary) +
        `<p style="${P_BODY}">This activity was marked <strong>completed</strong> in ${htmlStrong(workspaceName)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: eventLabel,
        introParagraphs: [`${keyPart} — ${summaryLine}`, `This activity was marked completed in ${workspaceName}.`],
        introInnerHtml,
        primaryCta: { label: 'View activity', href: activityUrl },
      };
      break;
    }
    case 'ACTIVITY_ATTACHMENT_ADDED': {
      addReporter();
      addAssignee();
      await addMembers();
      await addManagers();
      const fileName = str(p, 'fileName');
      const subject = `${keyPart} ${eventLabel}`;
      let inner = activityLeadHtml(activityKey, summary) + `<p style="${P_BODY}">A file was attached to this activity in ${htmlStrong(workspaceName)}.</p>`;
      const textLines = [`${keyPart} — ${summaryLine}`, `A file was attached to this activity in ${workspaceName}.`];
      if (fileName) {
        inner += `<p style="${P_BODY}">File: ${htmlStrong(fileName)}</p>`;
        textLines.push(`File: ${fileName}`);
      }
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: eventLabel,
        introParagraphs: textLines,
        introInnerHtml: inner,
        primaryCta: { label: 'View activity', href: activityUrl },
      };
      break;
    }
    default:
      return { payloads: [], emptyReason: NO_RECIPIENTS };
  }

  // Q788.4 — prefer USER_MENTIONED over ACTIVITY_COMMENTED for the same recipients.
  if (ev.type === 'ACTIVITY_COMMENTED') {
    const raw = p.suppressRecipientUserIds;
    if (Array.isArray(raw)) {
      for (const id of raw) {
        if (typeof id === 'string' && id) recipientIds.delete(id);
      }
    }
  }

  const beforeActorStrip = recipientIds.size;
  const actorId = ev.actorUserId ?? undefined;
  if (actorId && STRIP_ACTOR_FROM_FINAL.has(ev.type)) {
    recipientIds.delete(actorId);
  }
  const emptyReason = recipientIds.size === 0 && beforeActorStrip > 0 ? ACTOR_EXCLUDED : NO_RECIPIENTS;

  if (recipientIds.size === 0 || !compose) return { payloads: [], emptyReason };

  const branding = await loadCollaborationEmailBranding();
  const users = await prisma.user.findMany({
    where: { id: { in: [...recipientIds] } },
    select: { id: true, email: true },
  });

  const out: CollaborationEmailPayload[] = [];
  for (const u of users) {
    if (!u.email?.trim()) continue;
    const composed = composeCollaborationNotificationEmail(branding, compose);
    out.push({ to: u.email.trim(), ...composed });
  }
  if (out.length === 0) return { payloads: [], emptyReason: NO_RECIPIENTS };
  return { payloads: out, emptyReason: null };
}
