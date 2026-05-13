import prisma from '../../platform/persistence/prisma.js';
import { mergeWorkspaceNotificationDefaultsFromDb, matrixRowsToRuleWrites } from './workspace-notification-defaults.service.js';

/** Effective toggle for `(eventType, recipientKey)` after instance defaults + optional workspace custom rules. */
export type NotificationRecipientEnabled = (eventType: string, recipientKey: string) => boolean;

function ruleKey(eventType: string, recipientKey: string): string {
  return `${eventType}::${recipientKey}`;
}

export async function getNotificationRecipientEnabled(workspaceId: string): Promise<NotificationRecipientEnabled> {
  const instanceRow = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { workspaceNotificationDefaults: true },
  });
  const defaults = mergeWorkspaceNotificationDefaultsFromDb(instanceRow?.workspaceNotificationDefaults ?? null);
  const flatDefaults = new Map<string, boolean>();
  for (const w of matrixRowsToRuleWrites(defaults.rows)) {
    flatDefaults.set(ruleKey(w.eventType, w.roleKey), w.enabled);
  }

  const scheme = await prisma.notificationScheme.findUnique({
    where: { workspaceId },
    select: { id: true, usesCustomNotificationMatrix: true },
  });

  if (!scheme?.usesCustomNotificationMatrix) {
    return (eventType, recipientKey) => Boolean(flatDefaults.get(ruleKey(eventType, recipientKey)));
  }

  const rules = await prisma.notificationRule.findMany({
    where: { schemeId: scheme.id },
    select: { eventType: true, roleKey: true, enabled: true },
  });
  const custom = new Map<string, boolean>();
  for (const r of rules) {
    custom.set(ruleKey(r.eventType, r.roleKey), r.enabled);
  }

  return (eventType, recipientKey) => {
    const k = ruleKey(eventType, recipientKey);
    if (custom.has(k)) return Boolean(custom.get(k));
    return Boolean(flatDefaults.get(k));
  };
}
