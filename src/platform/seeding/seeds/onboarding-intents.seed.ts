/** NG-099 — intent checkbox keys (MVP0 lock; labels for UI). */
export const ONBOARDING_INTENT_KEYS = [
  'TRACK_WORK',
  'CONTRIBUTE_TASKS',
  'PLAN_PROJECTS',
  'OVERSEE_PROJECTS',
  'CONFIGURE_WORKSPACES',
  'MANAGE_PLATFORM',
  'JUST_EXPLORING',
] as const;

export type OnboardingIntentKey = (typeof ONBOARDING_INTENT_KEYS)[number];

export const ONBOARDING_INTENTS: { key: OnboardingIntentKey; label: string }[] = [
  { key: 'TRACK_WORK', label: 'Track my work' },
  { key: 'CONTRIBUTE_TASKS', label: 'Contribute to activities' },
  { key: 'PLAN_PROJECTS', label: 'Plan projects and timelines' },
  { key: 'OVERSEE_PROJECTS', label: 'Oversee progress and reporting' },
  { key: 'CONFIGURE_WORKSPACES', label: 'Configure workspaces' },
  { key: 'MANAGE_PLATFORM', label: 'Manage the platform' },
  { key: 'JUST_EXPLORING', label: "I'm just exploring" },
];
