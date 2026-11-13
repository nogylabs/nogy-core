import { ONBOARDING_INTENT_KEYS } from './onboarding-intents.seed.js';

/**
 * NG-609 — product onboarding catalog v4+ (seed module; bump version when rows change).
 * v3 rows archived in `onboarding-task-catalog.v3-legacy.seed.ts` — never provisioned.
 * Eligibility is applied in `provision-onboarding-tasks.service.ts` (intents, departments, MQ2, MQ7).
 */
export const ONBOARDING_CATALOG_VERSION = 6;

/** Parent rollup row — one per user provision batch (NG-099 Ph4b). */
export const ONBOARDING_PARENT_CATALOG_KEY = 'NG099_ONBOARDING_PARENT';

const ALL_INTENTS = [...ONBOARDING_INTENT_KEYS] as string[];

/** Keys allowed when profile is solely `JUST_EXPLORING` (NG-609 Q609.7). */
export const ONBOARDING_JUST_EXPLORING_KEYS: readonly string[] = [
  'NG609_HOME_NAVIGATION',
  'NG609_EXPLORE_WORKSPACE',
  'NG609_UPDATE_PROFILE',
  'NG759_EXPLORE_PRODUCTS_SERVICES',
  'NG759_OPEN_CATALOGUE_RELATIONSHIPS',
  'NG759_RENAME_OR_CREATE_PRODUCT',
  'NG759_ATTACH_PRODUCT_TO_WORKSPACE',
] as const;

export type OnboardingMissionParts = {
  welcome?: string;
  goal: string;
  whatYouCanFind: string[];
  tryThis: string[];
  usefulToKnow?: string[];
  suggestedRoute?: string;
};

/** Assembles `Activity.description` from mission template (plain text). */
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

/** Parent rollup description — NG-609 plan (product copy). */
export const ONBOARDING_PARENT_MISSION_DESCRIPTION = `This activity contains a few quick missions to help you learn the platform.
You'll explore navigation, create and update activities, work with boards, and discover how workspaces are organized.
Complete the sub-tasks below and mark them as done as you go.`;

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

/** Base catalog for typical authenticated users (`USER`) — NG-609 missions 1–5, 9. */
export const ONBOARDING_TASK_CATALOG: OnboardingCatalogRow[] = [
  {
    key: 'NG609_HOME_NAVIGATION',
    title: 'Explore Home',
    description: `Goal: Learn the Home section and the main navigation links used every day.

What you'll find:
• Home — your starting point and quick overview
• My Work — activities assigned or relevant to you
• Workspaces — all workspaces you can access
• Favorites — saved workspaces, views, and boards
• Filters — personal and shared filters
• Boards — Scrum and Kanban boards

Try this:
• Open Home
• Visit My Work, Workspaces, Favorites, Filters, and Boards
• Spend a minute exploring each area

Tip:
Most work is managed inside workspaces. Home helps you find where to go next.

Suggested route: /home`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 10,
    deepLink: '/home',
  },
  {
    key: 'NG609_ACTIVITY_PRACTICE',
    title: 'Work in one activity',
    description: `Goal: Learn how activities move from creation to completion.

What you'll find:
• Activity details, assignee, and priority
• Status changes on boards and activity views
• Comments and attachments
• Status Flow to understand the workflow

Try this:
• Create a test sub-task
• Assign it to yourself
• Set High priority
• Move it through a few statuses
• Mark it as done
• Add a comment
• Attach an image
• Open Status Flow and review the workflow

Tip:
Activities are the heart of the platform. Most work, collaboration, and tracking happens here.`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 20,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG609_CREATE_DEPARTMENT_WORKSPACE',
    title: 'Create a Department Workspace',
    description: `Goal: Learn how to create a workspace for a team, department, or functional area.

What you'll find:
• The Workspaces hub
• Workspace creation options
• Department workspaces for organizing teams and activities

Try this:
• Open Home → Workspaces
• Start Create Workspace
• Create a Department workspace with a clear name and purpose

Tip:
Workspaces are where teams organize activities, boards, plans, and documentation.

Suggested route: /home/workspaces`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 30,
    deepLink: '/home/workspaces',
  },
  {
    key: 'NG609_EXPLORE_WORKSPACE',
    title: 'Explore Your Workspace',
    description: `Goal: Explore the main views available in every workspace.

What you'll find:
• Activities for managing work
• Insights for workspace metrics and KPIs
• Plan for timelines, milestones, and versions
• Wiki for documentation and knowledge sharing
• A default Kanban board

Try this:
• Open Activities and explore the work list
• Open Insights and review a KPI
• Open Plan and browse the timeline
• Open Wiki and open a page
• Open the Kanban board and view the activity cards

Tip:
Most teams spend their time working across Activities, Boards, Plan, and Wiki.

Where to start: Open the Workspace menu and select Onboarding Desk.`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 40,
    deepLink: '/workspaces/{workspaceId}/activities',
  },
  {
    key: 'NG609_WORKSPACE_SETTINGS',
    title: 'Explore Workspace Settings',
    description: `Goal: Learn how a workspace is configured and managed.

What you can find:
• Create Board to add Kanban or Scrum boards
• Access to manage members, guests, and invitations
• Permissions to control what each role can do
• Schemes for hierarchy, screens, boards, and fields
• Notifications for workspace-specific notification settings
• Defaults for priorities and workspace behavior

Try this:
• Open the workspace Settings
• Review Access, Permissions, Schemes, Notifications, and Defaults
• Try Create Board if your role allows it

Useful to know:
• Some settings may be read-only depending on your role
• These are the same tools used by workspace managers and owners

Where to start:
• Open Onboarding Desk from the Workspace menu
• Click Settings in the left navigation`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 50,
    deepLink: '/workspaces/{workspaceId}/settings?tab=access',
  },
  {
    key: 'NG609_UPDATE_PROFILE',
    title: 'Update Your Profile',
    description: `Goal: Keep your account details up to date.

What you can find:
• Profile settings including your photo and display information
• Password settings for your account
• Personal account details visible to other users

Try this:
• Open your account settings
• Review your profile information
• Update your photo, password, or display name if needed

Useful to know:
• Available to all users
• Your profile information is used throughout the platform
• You can return here anytime to update your account details

Where to start:
• Click your avatar in the top-right corner
• Open Account`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 90,
    deepLink: '/account',
  },
  {
    key: 'NG759_EXPLORE_PRODUCTS_SERVICES',
    title: 'Explore Products & Services',
    description: `Goal: Open the organisation catalogue and review example Products, Services, and Components.

What you can find:
• Home → Products & Services list
• Example data rows you can rename or archive
• Product Versions on product detail

Try this:
• Open Products & Services
• Switch between Products, Services, and Components
• Open one example Product and review its Versions

Tip:
Examples are not attached to any Workspace until you associate them.

Suggested route: /home/products-services`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 55,
    deepLink: '/home/products-services',
  },
  {
    key: 'NG759_OPEN_CATALOGUE_RELATIONSHIPS',
    title: 'Open Relationships',
    description: `Goal: Understand how Products, Services, and shared Components link together.

What you can find:
• Relationships view on Products & Services
• Shared Components reused across Services
• Direct Product–Component links

Try this:
• Open Products & Services
• Switch to Relationships
• Follow a Product → Service → Component path

Suggested route: /home/products-services`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 56,
    deepLink: '/home/products-services',
  },
  {
    key: 'NG759_RENAME_OR_CREATE_PRODUCT',
    title: 'Rename or create your first Product',
    description: `Goal: Make the catalogue yours — rename an example or create a real Product.

What you can find:
• Edit on example catalogue rows
• Create Product for a new entry

Try this:
• Rename an example Product to match your organisation, or
• Create a new Product with a clear name and description

Tip:
Once you edit an example, it stays yours — upgrades never reset it.

Suggested route: /home/products-services`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 57,
    deepLink: '/home/products-services',
  },
  {
    key: 'NG759_ATTACH_PRODUCT_TO_WORKSPACE',
    title: 'Attach a Product to a Workspace',
    description: `Goal: Associate a Product with a Workspace so it becomes available for work in that space.

What you can find:
• Workspace Settings → Products & Services
• Attach / detach catalogue entities

Try this:
• Open a Workspace you own or manage
• Open Settings → Products & Services
• Attach one Product

Tip:
Activity pickers only offer Products/Services after Workspace association.

Suggested route: /home/workspaces`,
    intents: ALL_INTENTS,
    departments: [],
    priority: 58,
    deepLink: '/home/workspaces',
  },
];

/** Admin catalog slice — NG-609 missions 6–8 (`ADMIN` / `SYSTEM_ADMIN`, MQ2). */
export const ONBOARDING_TASK_CATALOG_ADMIN: OnboardingCatalogRow[] = [
  {
    key: 'NG609_MANAGE_USERS',
    title: 'Manage Users',
    description: `Goal: Learn how user accounts and access requests are managed across the platform.

What you can find:
• Manage Users to view, create, disable, and manage user accounts
• Access Requests to review pending requests when self-registration is disabled
• User details, roles, status, and account information

Try this:
• Open Manage Users from Global Settings
• Search for your own account
• Review the information available on a user profile
• Open Access Requests and check for pending requests

Useful to know:
• Available only to Administrators and System Administrators
• User management applies across the entire platform, not just a single workspace

Where to start:
• Open the main menu
• Go to Settings → Manage Users`,
    intents: ALL_INTENTS,
    departments: [],
    adminCatalogOnly: true,
    priority: 60,
    deepLink: '/settings/users',
  },
  {
    key: 'NG609_CONFIGURE_EMAIL',
    title: 'Configure Email Notifications',
    description: `Goal: Learn how the platform sends email notifications to users.

What you can find:
• Notifications & Email settings for the entire platform
• SMTP configuration used to send outbound emails
• Notification rules and email delivery settings

Try this:
• Open Notifications & Email from Global Settings
• Review the SMTP configuration
• Explore the available notification settings

Useful to know:
• Available only to System Administrators
• Email notifications will not be sent until a valid SMTP server is configured
• Changes affect the entire platform

Where to start:
• Open the main menu
• Go to Settings → Notifications & Email`,
    intents: ALL_INTENTS,
    departments: [],
    adminCatalogOnly: true,
    systemAdminOnly: true,
    priority: 70,
    deepLink: '/settings/notifications',
  },
  {
    key: 'NG609_CREATE_PORTFOLIO_WORKSPACE',
    title: 'Create Portfolio Workspace',
    description: `Goal: Learn how to organize teams and workspaces using a portfolio hierarchy.

What you can find:
• Portfolio workspaces for programs, products, or business areas
• Parent and child workspace relationships
• Workspace hierarchy and organization structures

Try this:
• Create a new Portfolio workspace
• Create a Development workspace under that portfolio
• Confirm both appear in the workspace hierarchy

Useful to know:
• Available only to Administrators and System Administrators
• Portfolio workspaces help organize multiple teams and departments under a shared structure
• Child workspaces can have their own activities, boards, plans, and documentation

Where to start:
• Open Home → Workspaces
• Or open Settings → Workspaces`,
    intents: ['MANAGE_PLATFORM'],
    departments: [],
    adminCatalogOnly: true,
    requiresElevated: true,
    priority: 80,
    deepLink: '/settings/workspaces',
  },
];
