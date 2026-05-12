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

const P_BODY = `margin:0 0 16px 0;font-size:16px;line-height:24px;color:${EMAIL_TEXT};`;
const P_MUTED = 'margin:0 0 16px 0;font-size:14px;line-height:20px;color:#6b7280;';

async function loadWorkspaceBasics(workspaceId: string) {
  return prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, name: true, ownerUserId: true },
  });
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

function formatRole(role: string): string {
  return role?.trim() || 'MEMBER';
}

export async function resolveWorkspaceNotificationEvent(ev: DomainEvent): Promise<CollaborationEmailPayload[]> {
  if (!ev.workspaceId) return [];
  const ws = await loadWorkspaceBasics(ev.workspaceId);
  if (!ws) return [];
  const isEnabled = await getNotificationRecipientEnabled(ev.workspaceId);
  const branding = await loadCollaborationEmailBranding();
  const base = getFrontendBaseUrl();
  const workspaceSettingsUrl = `${base}/workspaces/${ws.id}/settings`;
  const p = asRecord(ev.payload);
  const actorId = ev.actorUserId ?? undefined;

  const recipientIds = new Set<string>();

  const addAffected = (userId: string) => {
    if (userId && isEnabled(ev.type, 'affected_user')) recipientIds.add(userId);
  };
  const addManagers = async () => {
    if (!isEnabled(ev.type, 'managers')) return;
    for (const uid of await managerUserIds(ws.id)) {
      if (actorId && uid === actorId) continue;
      recipientIds.add(uid);
    }
  };
  const addOwner = () => {
    if (!isEnabled(ev.type, 'owner') || !ws.ownerUserId) return;
    if (actorId && ws.ownerUserId === actorId) return;
    recipientIds.add(ws.ownerUserId);
  };

  let compose: CollaborationEmailComposeParams | null = null;

  switch (ev.type) {
    case 'WORKSPACE_USER_ADDED': {
      const uid = str(p, 'affectedUserId');
      const role = formatRole(str(p, 'role'));
      addAffected(uid);
      await addManagers();
      addOwner();
      const names = await userDisplayNameByIds([uid]);
      const addedName = uid ? names.get(uid) ?? 'Someone' : 'Someone';
      const subject = `${addedName} added to ${ws.name}`;
      const introInnerHtml = `<p style="${P_MUTED}">You are receiving this because of your workspace notification settings.</p><p style="${P_BODY}">${htmlStrong(addedName)} has been added as ${htmlStrong(role)} to ${htmlStrong(ws.name)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: 'Member added',
        introParagraphs: [
          'You are receiving this because of your workspace notification settings.',
          `${addedName} has been added as ${role} to ${ws.name}.`,
        ],
        introInnerHtml,
        primaryCta: { label: 'Open workspace settings', href: workspaceSettingsUrl },
      };
      break;
    }
    case 'WORKSPACE_USER_REMOVED': {
      const uid = str(p, 'affectedUserId');
      addAffected(uid);
      await addManagers();
      addOwner();
      const names = await userDisplayNameByIds([uid]);
      const removedName = uid ? names.get(uid) ?? 'Someone' : 'Someone';
      const subject = `${removedName} removed from ${ws.name}`;
      const introInnerHtml = `<p style="${P_MUTED}">You are receiving this because of your workspace notification settings.</p><p style="${P_BODY}">${htmlStrong(removedName)} was removed from ${htmlStrong(ws.name)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: 'Member removed',
        introParagraphs: [
          'You are receiving this because of your workspace notification settings.',
          `${removedName} was removed from ${ws.name}.`,
        ],
        introInnerHtml,
        primaryCta: { label: 'Open workspace settings', href: workspaceSettingsUrl },
      };
      break;
    }
    case 'WORKSPACE_ROLE_CHANGED': {
      const uid = str(p, 'affectedUserId');
      const prev = str(p, 'previousRole');
      const next = str(p, 'newRole');
      addAffected(uid);
      await addManagers();
      addOwner();
      const names = await userDisplayNameByIds([uid]);
      const person = uid ? names.get(uid) ?? 'Someone' : 'Someone';
      const nextRole = next?.trim() || '?';
      const subject = `${person} changed role in ${ws.name}`;
      const introInnerHtml = `<p style="${P_MUTED}">You are receiving this because of your workspace notification settings.</p><p style="${P_BODY}">${htmlStrong(person)} new role ${htmlStrong(nextRole)} in ${htmlStrong(ws.name)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: 'Workspace role changed',
        introParagraphs: [
          'You are receiving this because of your workspace notification settings.',
          `${person} new role ${nextRole} in ${ws.name}.`,
          `Previous role: ${prev || '?'}.`,
        ],
        introInnerHtml,
        detailLines: prev ? [`Previous role (before change): ${prev}`] : undefined,
        primaryCta: { label: 'Open workspace settings', href: workspaceSettingsUrl },
      };
      break;
    }
    case 'WORKSPACE_OWNER_CHANGED': {
      const prevOwner = str(p, 'previousOwnerUserId');
      const nextOwner = str(p, 'newOwnerUserId');
      if (prevOwner) addAffected(prevOwner);
      if (nextOwner) addAffected(nextOwner);
      await addManagers();
      addOwner();
      const names = await userDisplayNameByIds([prevOwner, nextOwner]);
      const oldName = prevOwner ? names.get(prevOwner) ?? prevOwner : 'Previous owner';
      const newName = nextOwner ? names.get(nextOwner) ?? nextOwner : 'New owner';
      const subject = `Workspace ownership transferred in ${ws.name}`;
      const introInnerHtml = `<p style="${P_MUTED}">You are receiving this because of your workspace notification settings.</p><p style="${P_BODY}">Ownership in ${htmlStrong(ws.name)} has been transferred from ${htmlStrong(oldName)} to ${htmlStrong(newName)}.</p>`;
      compose = {
        documentTitle: subject,
        preheader: subject,
        subject,
        headline: 'Ownership transferred',
        introParagraphs: [
          'You are receiving this because of your workspace notification settings.',
          `Ownership in ${ws.name} has been transferred from ${oldName} to ${newName}.`,
        ],
        introInnerHtml,
        primaryCta: { label: 'Open workspace settings', href: workspaceSettingsUrl },
      };
      break;
    }
    default:
      return [];
  }

  if (recipientIds.size === 0 || !compose) return [];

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
  return out;
}
