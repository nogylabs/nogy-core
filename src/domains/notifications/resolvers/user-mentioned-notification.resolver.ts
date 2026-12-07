import type { DomainEvent } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getFrontendBaseUrl } from '../../../platform/email/frontend-url.js';
import { htmlStrong } from '../../../platform/email/templates/html-escape.js';
import { EMAIL_TEXT } from '../../../platform/email/templates/partials/email-styles.js';
import { parseCanonicalMentionTokens } from '../../../shared/mentions/mention-token.js';
import {
  composeCollaborationNotificationEmail,
  loadCollaborationEmailBranding,
} from '../collaboration-notification-email.js';
import { getNotificationRecipientEnabled } from '../notification-effective-rules.js';
import type { CollaborationEmailPayload } from './activity-notification.resolver.js';

const P_BODY = `margin:0 0 16px 0;font-size:16px;line-height:24px;color:${EMAIL_TEXT};`;

function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}

function str(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  return typeof v === 'string' ? v : '';
}

async function loadSourceMarkdown(sourceKind: string, sourceId: string): Promise<string | null> {
  if (sourceKind === 'ACTIVITY') {
    const row = await prisma.activity.findUnique({
      where: { id: sourceId },
      select: { description: true },
    });
    return row?.description ?? null;
  }
  if (sourceKind === 'ACTIVITY_COMMENT') {
    const row = await prisma.activityComment.findFirst({
      where: { id: sourceId, deletedAt: null },
      select: { body: true },
    });
    return row?.body ?? null;
  }
  if (sourceKind === 'WIKI_PAGE') {
    const row = await prisma.wikiPage.findFirst({
      where: { id: sourceId, archivedAt: null },
      select: { contentMarkdown: true },
    });
    return row?.contentMarkdown ?? null;
  }
  return null;
}

function deepLinkForSource(params: {
  sourceKind: string;
  sourceId: string;
  workspaceId: string;
  activityKey?: string | null;
  occurrenceId?: string | null;
  wikiPageId?: string | null;
}): string {
  const base = getFrontendBaseUrl();
  const highlight = params.occurrenceId
    ? `mention=${encodeURIComponent(params.occurrenceId)}`
    : '';
  if (params.sourceKind === 'WIKI_PAGE') {
    const pageId = params.wikiPageId || params.sourceId;
    const qs = highlight ? `?${highlight}` : '';
    return `${base}/workspaces/${params.workspaceId}/wiki/${pageId}${qs}`;
  }
  const key = params.activityKey?.trim();
  if (key) {
    const qs = highlight
      ? `?${highlight}${params.sourceKind === 'ACTIVITY_COMMENT' ? `&comment=${encodeURIComponent(params.sourceId)}` : ''}`
      : params.sourceKind === 'ACTIVITY_COMMENT'
        ? `?comment=${encodeURIComponent(params.sourceId)}`
        : '';
    return `${base}/workspaces/${params.workspaceId}/activities/${encodeURIComponent(key)}${qs}`;
  }
  return `${base}/workspaces/${params.workspaceId}/activities`;
}

/**
 * NG-788-P3 — resolve USER_MENTIONED using the existing collaboration email shell.
 * Recipient = mentioned user only; stale episodes suppressed when token absent.
 */
export async function resolveUserMentionedNotificationEvent(
  ev: DomainEvent,
): Promise<{ payloads: CollaborationEmailPayload[]; emptyReason: string | null }> {
  if (!ev.workspaceId) return { payloads: [], emptyReason: 'No recipients configured' };

  const isEnabled = await getNotificationRecipientEnabled(ev.workspaceId);
  if (!isEnabled('USER_MENTIONED', 'mentioned_user')) {
    return { payloads: [], emptyReason: 'No recipients configured' };
  }

  const p = asRecord(ev.payload);
  const recipientUserId = str(p, 'recipientUserId');
  const actorUserId = str(p, 'actorUserId') || ev.actorUserId || '';
  const sourceKind = str(p, 'sourceKind');
  const sourceId = str(p, 'sourceId');
  const occurrenceId = str(p, 'occurrenceId');
  const workspaceId = str(p, 'workspaceId') || ev.workspaceId;

  if (!recipientUserId || !sourceKind || !sourceId) {
    return { payloads: [], emptyReason: 'No recipients configured' };
  }
  if (recipientUserId === actorUserId) {
    return { payloads: [], emptyReason: 'No recipients after the actor was excluded' };
  }

  // Q788.5 — suppress if mention no longer present in committed source
  const markdown = await loadSourceMarkdown(sourceKind, sourceId);
  const stillMentioned = parseCanonicalMentionTokens(markdown).some(
    (t) => t.kind === 'user' && t.targetId === recipientUserId && t.sideEffectEligible,
  );
  if (!stillMentioned) {
    return { payloads: [], emptyReason: 'Mention no longer present in source' };
  }

  const parentActivityId =
    str(p, 'parentActivityId') ||
    (sourceKind === 'ACTIVITY' ? sourceId : '') ||
    ev.activityId ||
    '';

  const [workspace, activity, actor, recipient] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
    parentActivityId
      ? prisma.activity.findUnique({
          where: { id: parentActivityId },
          select: { key: true, summary: true },
        })
      : Promise.resolve(null),
    actorUserId
      ? prisma.user.findUnique({
          where: { id: actorUserId },
          select: { fullName: true, email: true },
        })
      : Promise.resolve(null),
    prisma.user.findUnique({
      where: { id: recipientUserId, lifecycleStatus: 'ACTIVE' },
      select: { id: true, email: true },
    }),
  ]);

  if (!recipient?.email?.trim()) {
    return { payloads: [], emptyReason: 'No recipients configured' };
  }

  const workspaceName = workspace?.name?.trim() || 'Workspace';
  const actorName =
    (actor?.fullName && actor.fullName.trim()) || actor?.email || 'Someone';
  const activityKey = activity?.key ?? '';
  const summary = activity?.summary ?? '';
  const keyPart = activityKey || 'Activity';
  const summaryLine = summary || keyPart;

  let placeText = `an activity in ${workspaceName}`;
  let placeHtml = `an activity in ${htmlStrong(workspaceName)}`;
  if (sourceKind === 'ACTIVITY_COMMENT') {
    placeText = `a comment on ${keyPart} in ${workspaceName}`;
    placeHtml = `a comment on ${htmlStrong(keyPart)} in ${htmlStrong(workspaceName)}`;
  } else if (sourceKind === 'ACTIVITY') {
    placeText = `${keyPart} in ${workspaceName}`;
    placeHtml = `${htmlStrong(keyPart)} in ${htmlStrong(workspaceName)}`;
  } else if (sourceKind === 'WIKI_PAGE') {
    placeText = `a wiki page in ${workspaceName}`;
    placeHtml = `a wiki page in ${htmlStrong(workspaceName)}`;
  }

  const headline = 'You were mentioned';
  const subject = `${keyPart} You were mentioned`;
  const introText = `${actorName} mentioned you in ${placeText}.`;
  const introInnerHtml =
    (activityKey && sourceKind !== 'WIKI_PAGE'
      ? `<p style="${P_BODY}">${htmlStrong(activityKey)} — ${htmlStrong(summaryLine)}</p>`
      : '') +
    `<p style="${P_BODY}">${htmlStrong(actorName)} mentioned you in ${placeHtml}.</p>`;

  const href = deepLinkForSource({
    sourceKind,
    sourceId,
    workspaceId,
    activityKey,
    occurrenceId,
    wikiPageId: sourceKind === 'WIKI_PAGE' ? sourceId : null,
  });

  const branding = await loadCollaborationEmailBranding();
  const composed = composeCollaborationNotificationEmail(branding, {
    documentTitle: subject,
    preheader: subject,
    subject,
    headline,
    introParagraphs: [introText],
    introInnerHtml,
    primaryCta: { label: 'View mention', href },
  });

  return {
    payloads: [{ to: recipient.email.trim(), ...composed }],
    emptyReason: null,
  };
}
