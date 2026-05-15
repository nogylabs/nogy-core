import { ONBOARDING_INTENT_KEYS } from './onboarding-intents.seed.js';

/**
 * NG-099 — MVP0 onboarding task catalog (seed module; bump version when rows change).
 * Eligibility is applied in `provision-onboarding-tasks.service.ts` (intents, departments, MQ2, MQ7).
 */
export const ONBOARDING_CATALOG_VERSION = 1;

export type OnboardingCatalogRow = {
  key: string;
  title: string;
  description: string;
  /** OR with profile intents — non-empty; must intersect profile selection. */
  intents: string[];
  /** OR with profile departments — empty = no department filter; else require intersection (MQ3). */
  departments: string[];
  /** Requires `MANAGE_PLATFORM` in profile intents (platform-oriented rows). */
  requiresElevated?: boolean;
  /** When true, row is only considered for global ADMIN or SYSTEM_ADMIN (MQ2). */
  adminCatalogOnly?: boolean;
  /** When true, only `SYSTEM_ADMIN` may receive this row (MQ6 system notifications). */
  systemAdminOnly?: boolean;
  priority: number;
  /** Relative path; `{workspaceId}` replaced with Onboarding Desk id at runtime. */
  deepLink?: string;
};

/** Base catalog for typical authenticated users (`USER`). */
export const ONBOARDING_TASK_CATALOG: OnboardingCatalogRow[] = [
  {
    key: 'NG099_OPEN_MY_WORK',
    title: 'Open My Work',
    description: 'See activities assigned to you and recent updates.',
    intents: [...ONBOARDING_INTENT_KEYS],
    departments: [],
    priority: 10,
    deepLink: '/home/my-work',
  },
  {
    key: 'NG099_OPEN_SEARCH',
    title: 'Open Search',
    description: 'Search across workspaces and activities.',
    intents: [...ONBOARDING_INTENT_KEYS],
    departments: [],
    priority: 20,
    deepLink: '/home/search',
  },
  {
    key: 'NG099_OPEN_ONBOARDING_ACTIVITIES',
    title: 'Review onboarding activities',
    description: 'Open the activities list for this onboarding workspace.',
    intents: [...ONBOARDING_INTENT_KEYS],
    departments: [],
    priority: 30,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_REVIEW_WORKSPACE_NOTIFICATIONS',
    title: 'Review workspace notification settings',
    description: 'Open notification scheme settings for this workspace.',
    intents: ['CONFIGURE_WORKSPACES', 'OVERSEE_PROJECTS', 'MANAGE_PLATFORM', 'PLAN_PROJECTS'],
    departments: [],
    priority: 120,
    deepLink: '/workspaces/{workspaceId}/settings?tab=notifications',
  },
];

/** Extra catalog rows for `ADMIN` / `SYSTEM_ADMIN` (MQ2). */
export const ONBOARDING_TASK_CATALOG_ADMIN: OnboardingCatalogRow[] = [
  {
    key: 'NG099_OPEN_MANAGE_USERS',
    title: 'Open user management',
    description: 'Review instance users from settings.',
    intents: [...ONBOARDING_INTENT_KEYS],
    departments: [],
    adminCatalogOnly: true,
    priority: 5,
    deepLink: '/settings/users',
  },
  {
    key: 'NG099_REVIEW_SYSTEM_NOTIFICATIONS',
    title: 'Review system notification settings',
    description: 'Instance-level notification policy (system administrators).',
    intents: ['MANAGE_PLATFORM', 'CONFIGURE_WORKSPACES', 'OVERSEE_PROJECTS'],
    departments: [],
    adminCatalogOnly: true,
    requiresElevated: true,
    systemAdminOnly: true,
    priority: 15,
    deepLink: '/settings/notifications',
  },
];
