/**
 * NG-098 — semantic recipient expansion keys stored in `NotificationRule.roleKey`
 * (Prisma column name is legacy; value is **recipientKey**, not workspace RBAC role).
 */

export const WORKSPACE_NOTIFICATION_RECIPIENT_KEYS = ['affected_user', 'managers', 'owner'] as const;
export type WorkspaceNotificationRecipientKey = (typeof WORKSPACE_NOTIFICATION_RECIPIENT_KEYS)[number];

export const ACTIVITY_NOTIFICATION_RECIPIENT_KEYS = ['reporter', 'assignee', 'members', 'managers'] as const;
export type ActivityNotificationRecipientKey = (typeof ACTIVITY_NOTIFICATION_RECIPIENT_KEYS)[number];

export const BOARD_NOTIFICATION_RECIPIENT_KEYS = ['affected_user', 'managers', 'owner'] as const;
export type BoardNotificationRecipientKey = (typeof BOARD_NOTIFICATION_RECIPIENT_KEYS)[number];

export const ALL_NOTIFICATION_RECIPIENT_KEYS = [
  ...WORKSPACE_NOTIFICATION_RECIPIENT_KEYS,
  ...ACTIVITY_NOTIFICATION_RECIPIENT_KEYS,
  ...BOARD_NOTIFICATION_RECIPIENT_KEYS,
] as const;

export type NotificationRecipientKey = (typeof ALL_NOTIFICATION_RECIPIENT_KEYS)[number];

export function isNotificationRecipientKey(s: string): s is NotificationRecipientKey {
  return (ALL_NOTIFICATION_RECIPIENT_KEYS as readonly string[]).includes(s);
}
