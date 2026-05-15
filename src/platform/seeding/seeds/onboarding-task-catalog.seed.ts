import { ONBOARDING_INTENT_KEYS } from './onboarding-intents.seed.js';

/**
 * NG-099 — MVP0 onboarding task catalog (seed module; bump version when rows change).
 * Eligibility is applied in `provision-onboarding-tasks.service.ts` (intents, departments, MQ2, MQ7).
 */
export const ONBOARDING_CATALOG_VERSION = 3;

/** Parent rollup row — one per user provision batch (Phase 4b). */
export const ONBOARDING_PARENT_CATALOG_KEY = 'NG099_ONBOARDING_PARENT';

const ALL_INTENTS = [...ONBOARDING_INTENT_KEYS] as string[];

/** Keys allowed when profile is solely `JUST_EXPLORING` (MQ7 cap — see NG-099 plan). */
export const ONBOARDING_JUST_EXPLORING_KEYS: readonly string[] = [
  'NG099_OPEN_HOME',
  'NG099_OPEN_MY_WORK',
  'NG099_OPEN_SEARCH',
  'NG099_OPEN_ONBOARDING_ACTIVITIES',
  'NG099_OPEN_ONBOARDING_KANBAN',
  'NG099_CREATE_FIRST_ACTIVITY',
] as const;

export type OnboardingMissionParts = {
  welcome?: string;
  goal: string;
  whatYouCanFind: string[];
  tryThis: string[];
  usefulToKnow?: string[];
  suggestedRoute?: string;
};

/** Assembles `Activity.description` from NG-099 mission template (plain text). */
export function formatOnboardingMissionDescription(parts: OnboardingMissionParts): string {
  const lines: string[] = [];
  if (parts.welcome?.trim()) lines.push(parts.welcome.trim());
  lines.push(`Goal: ${parts.goal.trim()}`);
  lines.push('');
  lines.push('What you can find:');
  for (const b of parts.whatYouCanFind) lines.push(`- ${b}`);
  lines.push('');
  lines.push('Try this:');
  for (const b of parts.tryThis) lines.push(`- ${b}`);
  if (parts.usefulToKnow?.length) {
    lines.push('');
    lines.push('Useful to know:');
    for (const b of parts.usefulToKnow) lines.push(`- ${b}`);
  }
  if (parts.suggestedRoute?.trim()) {
    lines.push('');
    lines.push(`Suggested route: ${parts.suggestedRoute.trim()}`);
  }
  return lines.join('\n');
}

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
    key: 'NG099_OPEN_HOME',
    title: 'Open Home',
    description: formatOnboardingMissionDescription({
      welcome: 'Home is the lightest place to start.',
      goal: 'See a cross-workspace snapshot of workspaces and recent activity before you drill into one workspace.',
      whatYouCanFind: [
        'Workspace and activity KPIs',
        'Recently touched workspaces',
        'Recently updated activities',
        'Shortcuts into Search, My Work, and workspaces',
      ],
      tryThis: [
        'Open Home from the main navigation',
        'Skim the KPI row, then open one workspace card',
        'Open one recent activity to see how detail feels',
      ],
      usefulToKnow: ['Home is informational — most edits happen inside a workspace, on boards, or in activity detail.'],
      suggestedRoute: '/home',
    }),
    intents: ALL_INTENTS,
    departments: [],
    priority: 5,
    deepLink: '/home',
  },
  {
    key: 'NG099_OPEN_MY_WORK',
    title: 'Open My Work',
    description: formatOnboardingMissionDescription({
      goal: 'See what is assigned to you and how “my work” is organized.',
      whatYouCanFind: [
        'Panels for assigned and related activity slices',
        'Quick links that respect your preferences',
      ],
      tryThis: [
        'Open My Work from the home area',
        'Scan one panel and open an activity that looks relevant',
      ],
      usefulToKnow: ['If a panel looks empty, it will fill in as work is assigned to you.'],
      suggestedRoute: '/home/my-work',
    }),
    intents: ALL_INTENTS,
    departments: [],
    priority: 10,
    deepLink: '/home/my-work',
  },
  {
    key: 'NG099_OPEN_SEARCH',
    title: 'Use Search',
    description: formatOnboardingMissionDescription({
      goal: 'Find activities across workspaces without hunting each tree first.',
      whatYouCanFind: [
        'Filters for assignee, reporter, text, and more',
        'Paging and sortable results',
        'A path into activity detail from results',
      ],
      tryThis: [
        'Open Search from the home area',
        'Run a simple text query or set one filter, then open a result',
      ],
      usefulToKnow: [
        'Search uses the same filter vocabulary as workspace lists where applicable.',
        'You can use the “Myself” shortcut in assignee/reporter filters when available.',
      ],
      suggestedRoute: '/home/search',
    }),
    intents: ALL_INTENTS,
    departments: [],
    priority: 15,
    deepLink: '/home/search',
  },
  {
    key: 'NG099_OPEN_ONBOARDING_ACTIVITIES',
    title: 'Open workspace activities',
    description: formatOnboardingMissionDescription({
      goal: 'Browse the hierarchy of work items in one workspace (tree vs flat search).',
      whatYouCanFind: [
        'Root activities and expandable children',
        'Filters aligned with Search where the list supports them',
      ],
      tryThis: [
        'Open the activities list for this onboarding workspace',
        'Expand one parent row and skim its children',
      ],
      usefulToKnow: ['Heavy text search in this list may switch to a flatter view — that is expected.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ALL_INTENTS,
    departments: [],
    priority: 20,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_OPEN_ONBOARDING_KANBAN',
    title: 'Open the onboarding Kanban',
    description: formatOnboardingMissionDescription({
      goal: 'See the same work on a board — statuses as columns and cards you can scan quickly.',
      whatYouCanFind: [
        'Columns mapped to workflow statuses',
        'Assignee and status context on cards',
      ],
      tryThis: [
        'After Start, you usually land on this workspace’s preset Kanban',
        'Move one card mentally through columns (you can try a transition when ready)',
      ],
      usefulToKnow: [
        'If you are not on the board yet, open it from this workspace’s boards entry or use Start from onboarding again.',
      ],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ALL_INTENTS,
    departments: [],
    priority: 25,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_CREATE_FIRST_ACTIVITY',
    title: 'Create your first activity',
    description: formatOnboardingMissionDescription({
      goal: 'Practice creating a real unit of work inside a workspace.',
      whatYouCanFind: [
        'Create entry points from the workspace shell or global shortcuts',
        'Required fields driven by the workspace screen scheme',
      ],
      tryThis: [
        'Create one small activity with a clear summary',
        'Open it from the list or toast to see detail',
      ],
      usefulToKnow: ['You need create permission on the workspace — Onboarding Desk is open for members and guests for create.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ['TRACK_WORK', 'CONTRIBUTE_TASKS', 'PLAN_PROJECTS', 'CONFIGURE_WORKSPACES', 'OVERSEE_PROJECTS', 'JUST_EXPLORING'],
    departments: [],
    priority: 30,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_MOVE_ACTIVITY_STATUS',
    title: 'Move an activity across statuses',
    description: formatOnboardingMissionDescription({
      goal: 'Connect board columns and detail status to the published activity flow.',
      whatYouCanFind: [
        'Valid transitions from the current status',
        'Global-entry targets when your flow allows them',
      ],
      tryThis: [
        'Pick one onboarding activity and change its status once',
        'Notice how lists and boards reflect the update',
      ],
      usefulToKnow: ['If a transition is missing, the flow for this workspace type may not allow it yet.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ['TRACK_WORK', 'CONTRIBUTE_TASKS'],
    departments: [],
    priority: 40,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_COMPLETE_ACTIVITY',
    title: 'Complete an activity',
    description: formatOnboardingMissionDescription({
      goal: 'Close the loop: done-like states and how lists and boards treat finished work.',
      whatYouCanFind: [
        'Done-like status categories',
        'Completed timestamp behaviour on the activity',
      ],
      tryThis: [
        'Choose one small activity and move it to a done-like status',
        'Confirm it appears in the expected column or filter',
      ],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ['TRACK_WORK', 'CONTRIBUTE_TASKS'],
    departments: [],
    priority: 45,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_COMMENT_ACTIVITY',
    title: 'Add a comment',
    description: formatOnboardingMissionDescription({
      goal: 'Use comments for lightweight collaboration on an activity.',
      whatYouCanFind: [
        'Comment thread on activity detail',
        'Pagination on longer threads',
      ],
      tryThis: [
        'Open any activity you can edit and add a short comment',
        'Edit or remove it if you need to correct a mistake',
      ],
      usefulToKnow: ['Comment permissions follow workspace activity permissions.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ['CONTRIBUTE_TASKS', 'TRACK_WORK'],
    departments: [],
    priority: 50,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_ASSIGN_ACTIVITY',
    title: 'Assign an activity',
    description: formatOnboardingMissionDescription({
      goal: 'Hand off work explicitly using the assignee field.',
      whatYouCanFind: [
        'Assignee on detail and create surfaces',
        'Member directory pickers scoped to the workspace',
      ],
      tryThis: [
        'Open an activity and assign it to another member if one exists',
        'Clear assignee if you were experimenting',
      ],
      usefulToKnow: ['Assignee changes are audited like other important activity edits.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities',
    }),
    intents: ['CONTRIBUTE_TASKS', 'PLAN_PROJECTS'],
    departments: [],
    priority: 110,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG099_FILTER_ASSIGNED_TO_ME',
    title: 'Filter assigned-to-me work',
    description: formatOnboardingMissionDescription({
      goal: 'Use list and search filters that understand “me” as the signed-in viewer.',
      whatYouCanFind: [
        'Assignee filters with a “Myself” shortcut where enabled',
        'URL state that keeps filters shareable',
      ],
      tryThis: [
        'Open this workspace’s activities with assignee set to yourself',
        'Try the same idea from Search with assigneeIds including the myself token',
      ],
      usefulToKnow: ['The myself token is resolved server-side on supported APIs.'],
      suggestedRoute: '/workspaces/{workspaceId}/activities?assigneeIds=currentUser',
    }),
    intents: ['TRACK_WORK'],
    departments: [],
    priority: 55,
    deepLink: '/workspaces/{workspaceId}/activities?assigneeIds=currentUser',
  },
  {
    key: 'NG099_OPEN_PLAN',
    title: 'Open Plan',
    description: formatOnboardingMissionDescription({
      goal: 'See timeline markers and how planning sits beside execution.',
      whatYouCanFind: [
        'Plan markers and lightweight timeline controls',
        'Links back into activity detail from the plan surface',
      ],
      tryThis: [
        'Open Plan for this workspace',
        'Pan the visible window and open one marker if present',
      ],
      usefulToKnow: ['Plan is read-leaning in MVP0 — deeper planning features evolve separately.'],
      suggestedRoute: '/workspaces/{workspaceId}/plan',
    }),
    intents: ['PLAN_PROJECTS', 'OVERSEE_PROJECTS'],
    departments: ['PRODUCT', 'OPERATIONS', 'DEVELOPMENT'],
    priority: 130,
    deepLink: '/workspaces/{workspaceId}/plan',
  },
  {
    key: 'NG099_OPEN_INSIGHTS',
    title: 'Open Insights',
    description: formatOnboardingMissionDescription({
      goal: 'Read workspace signals like throughput and aging without exporting yet.',
      whatYouCanFind: [
        'Workspace KPI style widgets',
        'Status-aware presentation where shipped',
      ],
      tryThis: [
        'Open Insights for this workspace',
        'Skim one metric and drill to an example activity if offered',
      ],
      suggestedRoute: '/workspaces/{workspaceId}/insights',
    }),
    intents: ['OVERSEE_PROJECTS', 'PLAN_PROJECTS'],
    departments: ['PRODUCT', 'OPERATIONS'],
    priority: 140,
    deepLink: '/workspaces/{workspaceId}/insights',
  },
  {
    key: 'NG099_CREATE_WORKSPACE',
    title: 'Create a workspace',
    description: formatOnboardingMissionDescription({
      goal: 'Stand up a container for activities, boards, and members when your role allows it.',
      whatYouCanFind: [
        'Workspace templates aligned to MVP0',
        'Creation flow from the workspaces home hub',
      ],
      tryThis: [
        'Open the workspaces browse hub',
        'Start a create flow and finish with a clear name and type',
      ],
      usefulToKnow: ['Workspace creation is limited to administrators in MVP0 — skip if you do not see Create.'],
      suggestedRoute: '/home/workspaces',
    }),
    intents: ['PLAN_PROJECTS', 'CONFIGURE_WORKSPACES'],
    departments: [],
    priority: 150,
    deepLink: '/home/workspaces',
  },
  {
    key: 'NG099_CREATE_BOARD',
    title: 'Create a board',
    description: formatOnboardingMissionDescription({
      goal: 'Add another board for activities when you are ready (advanced onboarding).',
      whatYouCanFind: [
        'Board types supported in MVP0',
        'Column and status mapping concepts',
      ],
      tryThis: [
        'From boards entry points, start a board create flow for this workspace',
        'Keep the first board simple — Kanban is the default shape',
      ],
      usefulToKnow: [
        'Board creation is intentionally later in onboarding — it assumes you are comfortable with activities.',
      ],
      suggestedRoute: '/home/boards',
    }),
    intents: ['PLAN_PROJECTS', 'CONFIGURE_WORKSPACES'],
    departments: [],
    priority: 180,
    deepLink: '/home/boards',
  },
  {
    key: 'NG099_REVIEW_WORKSPACE_MEMBERS',
    title: 'Review workspace members',
    description: formatOnboardingMissionDescription({
      goal: 'See who has access and how workspace roles differ.',
      whatYouCanFind: [
        'Members, guests, and visibility context',
        'Role pickers where you can change membership',
      ],
      tryThis: [
        'Open workspace settings on the Access tab',
        'Review one member row and one guest policy control',
      ],
      suggestedRoute: '/workspaces/{workspaceId}/settings?tab=access',
    }),
    intents: ['CONFIGURE_WORKSPACES'],
    departments: [],
    priority: 160,
    deepLink: '/workspaces/{workspaceId}/settings?tab=access',
  },
  {
    key: 'NG099_REVIEW_PERMISSION_MATRIX',
    title: 'Review workspace permissions',
    description: formatOnboardingMissionDescription({
      goal: 'Connect “what roles can do” to everyday activity edits.',
      whatYouCanFind: [
        'Matrix of workspace roles versus permission codes',
        'Toggle patterns that enforce safe defaults',
      ],
      tryThis: [
        'Open workspace settings on the Permissions tab',
        'Find the activity edit row and compare Guest versus Member',
      ],
      usefulToKnow: ['Changes here affect everyone in the workspace — prefer read-only review first.'],
      suggestedRoute: '/workspaces/{workspaceId}/settings?tab=permissions',
    }),
    intents: ['CONFIGURE_WORKSPACES'],
    departments: [],
    priority: 170,
    deepLink: '/workspaces/{workspaceId}/settings?tab=permissions',
  },
  {
    key: 'NG099_REVIEW_WORKSPACE_NOTIFICATIONS',
    title: 'Review workspace notifications',
    description: formatOnboardingMissionDescription({
      goal: 'Align collaboration events with in-app and email behaviour for this workspace.',
      whatYouCanFind: [
        'Workspace notification scheme and rules matrix',
        'Reset paths when you need defaults again',
      ],
      tryThis: [
        'Open workspace settings on the Notifications tab',
        'Skim one rule row without changing it first',
      ],
      usefulToKnow: ['Workspace notifications are for collaboration signals — instance policy is separate.'],
      suggestedRoute: '/workspaces/{workspaceId}/settings?tab=notifications',
    }),
    intents: ['CONFIGURE_WORKSPACES', 'OVERSEE_PROJECTS', 'PLAN_PROJECTS', 'MANAGE_PLATFORM'],
    departments: [],
    priority: 175,
    deepLink: '/workspaces/{workspaceId}/settings?tab=notifications',
  },
  {
    key: 'NG099_REVIEW_ACTIVITY_FLOW',
    title: 'Review activity flow configuration',
    description: formatOnboardingMissionDescription({
      goal: 'Tie statuses and transitions to what you see in boards and detail.',
      whatYouCanFind: [
        'Type scheme and flow mapping surfaces inside workspace settings',
        'Published flow context for this workspace template',
      ],
      tryThis: [
        'Open workspace settings on the Schemes tab',
        'Locate flow mapping for activities and read-only review one transition',
      ],
      usefulToKnow: ['Changing flows impacts everyone — use draft and publish patterns from settings.'],
      suggestedRoute: '/workspaces/{workspaceId}/settings?tab=schemes',
    }),
    intents: ['CONFIGURE_WORKSPACES'],
    departments: [],
    priority: 185,
    deepLink: '/workspaces/{workspaceId}/settings?tab=schemes',
  },
];

/** Extra catalog rows for `ADMIN` / `SYSTEM_ADMIN` (MQ2). */
export const ONBOARDING_TASK_CATALOG_ADMIN: OnboardingCatalogRow[] = [
  {
    key: 'NG099_REVIEW_WORKSPACE_VISIBILITY',
    title: 'Review workspace visibility',
    description: formatOnboardingMissionDescription({
      goal: 'Understand OPEN versus PRIVATE workspaces and lifecycle tools operators use.',
      whatYouCanFind: [
        'Archived versus active lists',
        'Purge and restore entry points where shipped',
      ],
      tryThis: [
        'Open Manage workspaces in settings',
        'Compare visibility on one active workspace and skim archive policy copy',
      ],
      usefulToKnow: ['Destructive purge paths require explicit confirmation — use preview first.'],
      suggestedRoute: '/settings/workspaces',
    }),
    intents: ['MANAGE_PLATFORM'],
    departments: [],
    adminCatalogOnly: true,
    priority: 210,
    deepLink: '/settings/workspaces',
  },
  {
    key: 'NG099_OPEN_MANAGE_USERS',
    title: 'Open Manage users',
    description: formatOnboardingMissionDescription({
      goal: 'Operate account lifecycle from the admin shell when you manage the platform.',
      whatYouCanFind: [
        'Directory of users and lightweight account controls',
        'Account enabled toggles where shipped',
      ],
      tryThis: [
        'Open Manage users',
        'Search for your own account and review read-only fields you expect',
      ],
      usefulToKnow: ['ADMIN visibility may be narrower than SYSTEM_ADMIN — that is intentional.'],
      suggestedRoute: '/settings/users',
    }),
    intents: ['MANAGE_PLATFORM'],
    departments: [],
    adminCatalogOnly: true,
    priority: 215,
    deepLink: '/settings/users',
  },
  {
    key: 'NG099_REVIEW_SYSTEM_NOTIFICATIONS',
    title: 'Review system notification settings',
    description: formatOnboardingMissionDescription({
      goal: 'Review instance-level notification policy and SMTP readiness.',
      whatYouCanFind: [
        'System notification matrix',
        'SMTP and worker context when operators need it',
      ],
      tryThis: [
        'Open system notification settings',
        'Skim outbound mail gates without changing production values',
      ],
      usefulToKnow: ['SYSTEM_ADMIN owns this surface — ADMIN uses read-only system settings elsewhere.'],
      suggestedRoute: '/settings/notifications',
    }),
    intents: ['MANAGE_PLATFORM'],
    departments: [],
    adminCatalogOnly: true,
    requiresElevated: true,
    systemAdminOnly: true,
    priority: 220,
    deepLink: '/settings/notifications',
  },
];
