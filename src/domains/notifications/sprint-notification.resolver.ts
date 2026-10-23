import type { DomainEvent } from '@prisma/client';
import prisma from '../../platform/persistence/prisma.js';
import { getFrontendBaseUrl } from '../../platform/email/frontend-url.js';
import { htmlStrong } from '../../platform/email/templates/html-escape.js';
import { EMAIL_TEXT } from '../../platform/email/templates/partials/email-styles.js';
import {
  composeCollaborationNotificationEmail,
  loadCollaborationEmailBranding,
  type CollaborationEmailComposeParams,
} from './collaboration-notification-email.js';
import { getNotificationRecipientEnabled } from './notification-effective-rules.js';

export type SprintEmailPayload = { to: string; subject: string; html: string; text: string };

export type SprintNotificationResolution = {
  payloads: SprintEmailPayload[];
  emptyReason: string | null;
};

export const SPRINT_NO_RECIPIENTS = 'No recipients configured';
export const SPRINT_ACTOR_EXCLUDED = 'No recipients after the actor was excluded';

const P_BODY = `margin:0 0 16px 0;font-size:16px;line-height:24px;color:${EMAIL_TEXT};`;

export const SPRINT_NOTIFICATION_EVENT_TYPES = [
  'SPRINT_STARTED',
  'SPRINT_COMPLETED',
  'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
  'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT',
] as const;

export type SprintNotificationEventType = (typeof SPRINT_NOTIFICATION_EVENT_TYPES)[number];

export function isSprintNotificationEventType(type: string): type is SprintNotificationEventType {
  return (SPRINT_NOTIFICATION_EVENT_TYPES as readonly string[]).includes(type);
}

export type SprintActivityPeople = {
  reporterId?: string | null;
  assigneeId?: string | null;
};

export function collectSprintRecipientIds(input: {
  enabled: (recipientKey: string) => boolean;
  actorUserId?: string | null;
  ownerUserId?: string | null;
  managerIds: string[];
  people: SprintActivityPeople[];
  affectedUserId?: string | null;
}): { ids: string[]; emptyReason: string } {
  const ids = new Set<string>();
  if (input.enabled('affected_user') && input.affectedUserId) ids.add(input.affectedUserId);
  if (input.enabled('owner') && input.ownerUserId) ids.add(input.ownerUserId);
  if (input.enabled('managers')) {
    for (const id of input.managerIds) {
      if (id) ids.add(id);
    }
  }
  if (input.enabled('reporter')) {
    for (const person of input.people) {
      if (person.reporterId) ids.add(person.reporterId);
    }
  }
  if (input.enabled('assignee')) {
    for (const person of input.people) {
      if (person.assigneeId) ids.add(person.assigneeId);
    }
  }
  const beforeActorStrip = ids.size;
  if (input.actorUserId) ids.delete(input.actorUserId);
  const emptyReason = ids.size === 0 && beforeActorStrip > 0 ? SPRINT_ACTOR_EXCLUDED : SPRINT_NO_RECIPIENTS;
  return { ids: [...ids], emptyReason };
}

type SprintMailCopy = {
  subject: string;
  headline: string;
  paragraphs: string[];
  introInnerHtml: string;
  ctaLabel: string;
};

export function sprintNotificationCopy(input: {
  type: SprintNotificationEventType;
  sprintName: string;
  boardName: string;
  workspaceName: string;
  activityKey?: string;
  activitySummary?: string;
}): SprintMailCopy {
  const sprint = input.sprintName.trim() || 'Sprint';
  const board = input.boardName.trim() || 'board';
  const workspace = input.workspaceName.trim() || 'Workspace';
  const key = input.activityKey?.trim() || 'Activity';
  const summary = input.activitySummary?.trim() || key;

  if (input.type === 'SPRINT_STARTED') {
    const subject = `${sprint} started`;
    const sentence = `${sprint} has started on ${board} in ${workspace}.`;
    return {
      subject,
      headline: 'Sprint started',
      paragraphs: [sentence],
      introInnerHtml: `<p style="${P_BODY}">${htmlStrong(sprint)} has started on ${htmlStrong(board)} in ${htmlStrong(workspace)}.</p>`,
      ctaLabel: 'Open board',
    };
  }
  if (input.type === 'SPRINT_COMPLETED') {
    const subject = `${sprint} completed`;
    const sentence = `${sprint} was completed on ${board} in ${workspace}.`;
    return {
      subject,
      headline: 'Sprint completed',
      paragraphs: [sentence],
      introInnerHtml: `<p style="${P_BODY}">${htmlStrong(sprint)} was completed on ${htmlStrong(board)} in ${htmlStrong(workspace)}.</p>`,
      ctaLabel: 'Open board',
    };
  }
  const added = input.type === 'SPRINT_ACTIVITY_ADDED_TO_SPRINT';
  const subject = added ? `${key} added to ${sprint}` : `${key} removed from ${sprint}`;
  const verb = added ? 'was added to' : 'was removed from';
  const sentence = `${key} — ${summary} ${verb} ${sprint} in ${workspace}.`;
  return {
    subject,
    headline: added ? 'Activity added to sprint' : 'Activity removed from sprint',
    paragraphs: [sentence],
    introInnerHtml: `<p style="${P_BODY}">${htmlStrong(key)} — ${htmlStrong(summary)} ${verb} ${htmlStrong(sprint)} in ${htmlStrong(workspace)}.</p>`,
    ctaLabel: 'View activity',
  };
}

function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
}

function str(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  return typeof v === 'string' ? v : '';
}

export async function resolveSprintNotificationEvent(ev: DomainEvent): Promise<SprintNotificationResolution> {
  if (!ev.workspaceId || !isSprintNotificationEventType(ev.type)) {
    return { payloads: [], emptyReason: SPRINT_NO_RECIPIENTS };
  }
  const workspaceId = ev.workspaceId;
  const payload = asRecord(ev.payload);
  const sprintId = str(payload, 'sprintId');
  const boardId = ev.boardId ?? str(payload, 'boardId');
  const activityId = ev.activityId ?? str(payload, 'activityId');
  const activityScoped =
    ev.type === 'SPRINT_ACTIVITY_ADDED_TO_SPRINT' || ev.type === 'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT';

  const [workspace, board, managers, isEnabled, sprintPeople, activity] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { name: true, ownerUserId: true },
    }),
    boardId
      ? prisma.board.findUnique({ where: { id: boardId }, select: { name: true } })
      : Promise.resolve(null),
    prisma.workspaceMembership.findMany({
      where: { workspaceId, role: 'MANAGER' },
      select: { userId: true },
    }),
    getNotificationRecipientEnabled(workspaceId),
    !activityScoped && sprintId
      ? prisma.sprintActivity.findMany({
          where: { sprintId, removedAt: null },
          select: { activity: { select: { reporterId: true, assigneeId: true } } },
        })
      : Promise.resolve([]),
    activityScoped && activityId
      ? prisma.activity.findUnique({
          where: { id: activityId },
          select: { key: true, summary: true, reporterId: true, assigneeId: true },
        })
      : Promise.resolve(null),
  ]);

  if (!workspace) return { payloads: [], emptyReason: SPRINT_NO_RECIPIENTS };

  const people: SprintActivityPeople[] = activityScoped
    ? [{ reporterId: activity?.reporterId, assigneeId: activity?.assigneeId }]
    : sprintPeople.map((row) => ({
        reporterId: row.activity.reporterId,
        assigneeId: row.activity.assigneeId,
      }));

  const selected = collectSprintRecipientIds({
    enabled: (key) => isEnabled(ev.type, key),
    actorUserId: ev.actorUserId,
    ownerUserId: workspace.ownerUserId,
    managerIds: managers.map((row) => row.userId),
    people,
    affectedUserId: activityScoped ? activity?.assigneeId : null,
  });
  if (selected.ids.length === 0) {
    return { payloads: [], emptyReason: selected.emptyReason };
  }

  const copy = sprintNotificationCopy({
    type: ev.type,
    sprintName: str(payload, 'sprintName'),
    boardName: board?.name ?? '',
    workspaceName: workspace.name,
    activityKey: activity?.key || str(payload, 'activityKey'),
    activitySummary: activity?.summary,
  });
  const base = getFrontendBaseUrl();
  const activityKey = activity?.key || str(payload, 'activityKey');
  const link = activityScoped
    ? `${base}/workspaces/${workspaceId}/activities/${encodeURIComponent(activityKey || 'activity')}`
    : boardId
      ? `${base}/workspaces/${workspaceId}/boards/${boardId}`
      : `${base}/workspaces/${workspaceId}/boards`;

  const compose: CollaborationEmailComposeParams = {
    documentTitle: copy.subject,
    preheader: copy.subject,
    subject: copy.subject,
    headline: copy.headline,
    introParagraphs: copy.paragraphs,
    introInnerHtml: copy.introInnerHtml,
    primaryCta: { label: copy.ctaLabel, href: link },
  };

  const branding = await loadCollaborationEmailBranding();
  const users = await prisma.user.findMany({
    where: { id: { in: selected.ids } },
    select: { email: true },
  });
  const payloads: SprintEmailPayload[] = [];
  for (const user of users) {
    if (!user.email?.trim()) continue;
    const composed = composeCollaborationNotificationEmail(branding, compose);
    payloads.push({ to: user.email.trim(), ...composed });
  }
  if (payloads.length === 0) return { payloads: [], emptyReason: SPRINT_NO_RECIPIENTS };
  return { payloads, emptyReason: null };
}
