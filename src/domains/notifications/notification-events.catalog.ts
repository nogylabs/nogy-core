/**
 * Canonical registry for system-scoped notification policy keys (NG-097).
 * Keys MUST align with `DomainEvent.type` when those events are implemented.
 */
export type NotificationEventScope = 'system' | 'workspace';

export type SystemNotificationCatalogEntry = {
  eventKey: string;
  label: string;
  description: string;
  group: 'user_lifecycle' | 'access_governance' | 'operational';
  scope: NotificationEventScope;
  /** Default when row missing in `notificationPolicy.groups` */
  defaultEmailEnabled: boolean;
};

export const NOTIFICATION_POLICY_VERSION = 1 as const;

/** System hub toggles only — workspace matrix lives in NG-098 + `NotificationRule`. */
export const SYSTEM_NOTIFICATION_CATALOG: SystemNotificationCatalogEntry[] = [
  {
    eventKey: 'USER_INVITED',
    label: 'User invited',
    description: 'Email when a user is invited to the instance.',
    group: 'user_lifecycle',
    scope: 'system',
    defaultEmailEnabled: true,
  },
  {
    eventKey: 'USER_ACTIVATED',
    label: 'User activated',
    description: 'Email when a user completes activation.',
    group: 'user_lifecycle',
    scope: 'system',
    defaultEmailEnabled: true,
  },
  {
    eventKey: 'USER_PASSWORD_RESET_REQUESTED',
    label: 'Password reset requested',
    description: 'Email for forgot-password flow.',
    group: 'user_lifecycle',
    scope: 'system',
    defaultEmailEnabled: true,
  },
  {
    eventKey: 'ACCESS_REQUEST_SUBMITTED',
    label: 'Access request submitted',
    description: 'Email to requester when an access request is received.',
    group: 'access_governance',
    scope: 'system',
    defaultEmailEnabled: true,
  },
  {
    eventKey: 'ACCESS_REQUEST_DECISION',
    label: 'Access request decision',
    description: 'Email when an access request is approved or denied.',
    group: 'access_governance',
    scope: 'system',
    defaultEmailEnabled: true,
  },
  {
    eventKey: 'ACCESS_REQUEST_ADMIN_ALERT',
    label: 'Access request admin alert',
    description: 'Email to admins when a new access request needs review.',
    group: 'access_governance',
    scope: 'system',
    defaultEmailEnabled: true,
  },
];

const ALLOWED_KEYS = new Set(SYSTEM_NOTIFICATION_CATALOG.map((e) => e.eventKey));

export function isAllowedSystemNotificationKey(key: string): boolean {
  return ALLOWED_KEYS.has(key);
}

export function catalogEntriesForApi(): SystemNotificationCatalogEntry[] {
  return SYSTEM_NOTIFICATION_CATALOG.filter((e) => e.scope === 'system');
}
