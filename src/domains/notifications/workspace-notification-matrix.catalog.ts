/**
 * NG-098 — collaboration notification matrix catalog (Phase 0–3).
 * `recipientKeys` map to persisted `NotificationRule.roleKey` (recipientKey semantics).
 */
export type NotificationMatrixCategoryId = 'workspace' | 'activities' | 'boards';

export type WorkspaceNotificationMatrixCatalogEntry = {
  eventType: string;
  label: string;
  category: NotificationMatrixCategoryId;
  /** Persisted as `NotificationRule.roleKey` — recipient expansion groups (email-only MVP0). */
  recipientKeys: readonly string[];
  /** Default toggles when instance has no stored row (Phase 0 seed). */
  defaultRecipients: Record<string, boolean>;
  /** When true, row hidden until “Advanced” UI (optional). */
  advanced?: boolean;
};

/** Sidebar / matrix section order (matches UI). */
export const NOTIFICATION_MATRIX_CATEGORY_ORDER: readonly NotificationMatrixCategoryId[] = [
  'workspace',
  'activities',
  'boards',
] as const;

export const NOTIFICATION_MATRIX_CATEGORY_LABELS: Record<NotificationMatrixCategoryId, string> = {
  workspace: 'Workspace',
  activities: 'Activities',
  boards: 'Boards',
};

export const WORKSPACE_NOTIFICATION_MATRIX_CATALOG: WorkspaceNotificationMatrixCatalogEntry[] = [
  {
    eventType: 'WORKSPACE_USER_ADDED',
    label: 'User added to workspace',
    category: 'workspace',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: true, owner: false },
  },
  {
    eventType: 'WORKSPACE_USER_REMOVED',
    label: 'User removed from workspace',
    category: 'workspace',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: true, owner: false },
  },
  {
    eventType: 'WORKSPACE_ROLE_CHANGED',
    label: 'Workspace member role changed',
    category: 'workspace',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: true, owner: false },
  },
  {
    eventType: 'WORKSPACE_OWNER_CHANGED',
    label: 'Workspace ownership transferred',
    category: 'workspace',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: false, owner: true },
  },
  {
    eventType: 'ACTIVITY_CREATED',
    label: 'Activity created',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: true, assignee: true, members: false, managers: false },
  },
  {
    eventType: 'ACTIVITY_DELETED',
    label: 'Activity deleted',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: true, assignee: true, members: false, managers: false },
  },
  {
    eventType: 'ACTIVITY_ASSIGNED',
    label: 'Activity assignee changed',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: false, assignee: true, members: false, managers: false },
  },
  {
    eventType: 'ACTIVITY_COMMENTED',
    label: 'New comment on an activity',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: true, assignee: true, members: false, managers: false },
  },
  {
    eventType: 'USER_MENTIONED',
    label: 'You were mentioned',
    category: 'activities',
    recipientKeys: ['mentioned_user'],
    defaultRecipients: { mentioned_user: true },
  },
  {
    eventType: 'ACTIVITY_STATUS_CHANGE',
    label: 'Activity status changed',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: false, assignee: false, members: false, managers: false },
  },
  {
    eventType: 'ACTIVITY_COMPLETED',
    label: 'Activity completed',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: true, assignee: true, members: false, managers: false },
  },
  {
    eventType: 'ACTIVITY_ATTACHMENT_ADDED',
    label: 'Attachment added to activity',
    category: 'activities',
    recipientKeys: ['reporter', 'assignee', 'members', 'managers'],
    defaultRecipients: { reporter: false, assignee: false, members: false, managers: false },
  },
  {
    eventType: 'BOARD_CREATED',
    label: 'Board created',
    category: 'boards',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, managers: true, owner: true },
    advanced: true,
  },
  {
    eventType: 'BOARD_DELETED',
    label: 'Board deleted',
    category: 'boards',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, managers: true, owner: true },
    advanced: true,
  },
  {
    eventType: 'BOARD_SHARED',
    label: 'Board shared with users',
    category: 'boards',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: false, owner: false },
    advanced: true,
  },
  {
    eventType: 'SPRINT_STARTED',
    label: 'Sprint started',
    category: 'boards',
    recipientKeys: ['affected_user', 'reporter', 'assignee', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, reporter: false, assignee: false, managers: true, owner: true },
  },
  {
    eventType: 'SPRINT_COMPLETED',
    label: 'Sprint completed',
    category: 'boards',
    recipientKeys: ['affected_user', 'reporter', 'assignee', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, reporter: true, assignee: true, managers: true, owner: false },
  },
  {
    eventType: 'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
    label: 'Activity added to sprint',
    category: 'boards',
    recipientKeys: ['affected_user', 'reporter', 'assignee', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, reporter: false, assignee: false, managers: false, owner: false },
    advanced: true,
  },
  {
    eventType: 'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT',
    label: 'Activity removed from sprint',
    category: 'boards',
    recipientKeys: ['affected_user', 'reporter', 'assignee', 'managers', 'owner'],
    defaultRecipients: { affected_user: false, reporter: false, assignee: false, managers: false, owner: false },
    advanced: true,
  },
  {
    /** Legacy transport event — worker may still receive pre-rendered email payload. */
    eventType: 'BOARD_SHARED_WITH_USER',
    label: 'Board shared (email to user)',
    category: 'boards',
    recipientKeys: ['affected_user', 'managers', 'owner'],
    defaultRecipients: { affected_user: true, managers: false, owner: false },
  },
];

const ALLOWED = new Set(WORKSPACE_NOTIFICATION_MATRIX_CATALOG.map((e) => e.eventType));

export function isAllowedWorkspaceNotificationEventType(key: string): boolean {
  return ALLOWED.has(key);
}

export function catalogEntryForEventType(eventType: string): WorkspaceNotificationMatrixCatalogEntry | undefined {
  return WORKSPACE_NOTIFICATION_MATRIX_CATALOG.find((e) => e.eventType === eventType);
}

export function inferCategoryIdFromEventType(eventType: string): NotificationMatrixCategoryId {
  if (eventType.startsWith('WORKSPACE_')) return 'workspace';
  if (eventType.startsWith('BOARD') || eventType.startsWith('SPRINT_')) return 'boards';
  return 'activities';
}
