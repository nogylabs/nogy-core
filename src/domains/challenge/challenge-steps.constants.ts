export const CHALLENGE_STEP_KEYS = [
  'COMPLETE_ACTIVITY',
  'CREATE_WIKIPAGE',
  'EXPLORE_WORKSPACE',
] as const;

export type ChallengeStepKey = (typeof CHALLENGE_STEP_KEYS)[number];

export const CHALLENGE_PHASE_BY_STEP: Record<ChallengeStepKey, string> = {
  COMPLETE_ACTIVITY: 'MISSION_1_COMPLETE_ACTIVITY',
  CREATE_WIKIPAGE: 'MISSION_2_CREATE_WIKIPAGE',
  EXPLORE_WORKSPACE: 'MISSION_3_EXPLORE_WORKSPACE',
};

export const CHALLENGE_STEP_DURATION_SECONDS: Record<ChallengeStepKey, number> = {
  COMPLETE_ACTIVITY: 45,
  CREATE_WIKIPAGE: 60,
  EXPLORE_WORKSPACE: 90,
};

export const CHALLENGE_STEP_COPY: Record<
  ChallengeStepKey,
  { title: string; description: string; caption: string; tips: string[] }
> = {
  COMPLETE_ACTIVITY: {
    title: 'Complete an Activity',
    description: 'Complete any activity in the workspace where you are the reporter.',
    caption: 'Move an activity to Done to score points',
    tips: [
      'Open Activities from the sidebar',
      'Select or create an activity',
      'Move it to Done and watch your score increase',
    ],
  },
  CREATE_WIKIPAGE: {
    title: 'Create a Wiki Page',
    description: 'Create any new wiki page in the challenge workspace.',
    caption: 'Create a new wiki page with content',
    tips: [
      'Navigate to Wiki in the workspace',
      'Create a new page',
      'Add a heading and some content',
    ],
  },
  EXPLORE_WORKSPACE: {
    title: 'Explore NoGira',
    description: 'Visit workspace surfaces and try first-touch actions for bonus points.',
    caption: 'Explore Activities, Plan, Wiki, and Insights',
    tips: [
      'Use the sidebar to navigate',
      'Visit Activities, Plan, Wiki, and Insights',
      'Comment on an activity or add an attachment',
    ],
  },
};

export function stepKeyForPhase(phase: string): ChallengeStepKey | null {
  const entry = Object.entries(CHALLENGE_PHASE_BY_STEP).find(([, p]) => p === phase);
  return (entry?.[0] as ChallengeStepKey) ?? null;
}

export function missionIndexForPhase(phase: string): number {
  const key = stepKeyForPhase(phase);
  if (!key) return 0;
  return CHALLENGE_STEP_KEYS.indexOf(key);
}
