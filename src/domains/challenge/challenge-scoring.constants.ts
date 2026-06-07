import { PLATFORM_EVENT_TYPES } from '../../platform/events/platform-events.catalog.js';
import type { ChallengeStepKey } from './challenge-steps.constants.js';

export type ScoringActionKey =
  | 'COMPLETE_ACTIVITY'
  | 'CREATE_WIKIPAGE'
  | 'OPEN_ACTIVITIES'
  | 'OPEN_PLAN'
  | 'OPEN_INSIGHTS'
  | 'OPEN_WIKIPAGE'
  | 'ADD_COMMENT'
  | 'ADD_ATTACHMENT'
  | 'EDIT_ACTIVITY'
  | 'CREATE_ACTIVITY'
  | 'UPDATE_WIKIPAGE';

export const SCORING_ACTIONS: {
  actionKey: ScoringActionKey;
  platformEventType: string;
  basePoints: number;
  stepKey: ChallengeStepKey | null;
}[] = [
  { actionKey: 'COMPLETE_ACTIVITY', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMPLETED, basePoints: 100, stepKey: 'COMPLETE_ACTIVITY' },
  { actionKey: 'CREATE_WIKIPAGE', platformEventType: PLATFORM_EVENT_TYPES.WIKIPAGE_CREATED, basePoints: 100, stepKey: 'CREATE_WIKIPAGE' },
  { actionKey: 'OPEN_ACTIVITIES', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITIES_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_PLAN', platformEventType: PLATFORM_EVENT_TYPES.PLAN_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_INSIGHTS', platformEventType: PLATFORM_EVENT_TYPES.INSIGHTS_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_WIKIPAGE', platformEventType: PLATFORM_EVENT_TYPES.WIKIPAGE_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'ADD_COMMENT', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITY_COMMENTED, basePoints: 20, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'ADD_ATTACHMENT', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITY_ATTACHMENT_ADDED, basePoints: 25, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'EDIT_ACTIVITY', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITY_UPDATED, basePoints: 15, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'CREATE_ACTIVITY', platformEventType: PLATFORM_EVENT_TYPES.ACTIVITY_CREATED, basePoints: 30, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'UPDATE_WIKIPAGE', platformEventType: PLATFORM_EVENT_TYPES.WIKIPAGE_UPDATED, basePoints: 0, stepKey: 'EXPLORE_WORKSPACE' },
];

export function findScoringAction(platformEventType: string) {
  return SCORING_ACTIONS.find((a) => a.platformEventType === platformEventType);
}
