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
  | 'UPDATE_WIKIPAGE'
  | 'SEARCH_FILTER_APPLIED'
  | 'OPEN_CATEGORY_TODO'
  | 'OPEN_CATEGORY_IN_PROGRESS'
  | 'OPEN_CATEGORY_BLOCKED'
  | 'OPEN_CATEGORY_WAITING'
  | 'OPEN_CATEGORY_DONE'
  | 'WHITEBOARDS_VIEWED'
  | 'WHITEBOARD_OPENED'
  | 'ACCOUNT_VIEWED'
  | 'PROFILE_PHOTO_UPLOADED'
  | 'PAT_CREATED';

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
  { actionKey: 'SEARCH_FILTER_APPLIED', platformEventType: PLATFORM_EVENT_TYPES.SEARCH_FILTER_APPLIED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_CATEGORY_TODO', platformEventType: PLATFORM_EVENT_TYPES.CATEGORY_TODO_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_CATEGORY_IN_PROGRESS', platformEventType: PLATFORM_EVENT_TYPES.CATEGORY_IN_PROGRESS_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_CATEGORY_BLOCKED', platformEventType: PLATFORM_EVENT_TYPES.CATEGORY_BLOCKED_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_CATEGORY_WAITING', platformEventType: PLATFORM_EVENT_TYPES.CATEGORY_WAITING_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'OPEN_CATEGORY_DONE', platformEventType: PLATFORM_EVENT_TYPES.CATEGORY_DONE_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'WHITEBOARDS_VIEWED', platformEventType: PLATFORM_EVENT_TYPES.WHITEBOARDS_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'WHITEBOARD_OPENED', platformEventType: PLATFORM_EVENT_TYPES.WHITEBOARD_OPENED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'ACCOUNT_VIEWED', platformEventType: PLATFORM_EVENT_TYPES.ACCOUNT_VIEWED, basePoints: 10, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'PROFILE_PHOTO_UPLOADED', platformEventType: PLATFORM_EVENT_TYPES.PROFILE_PHOTO_UPLOADED, basePoints: 15, stepKey: 'EXPLORE_WORKSPACE' },
  { actionKey: 'PAT_CREATED', platformEventType: PLATFORM_EVENT_TYPES.PAT_CREATED, basePoints: 15, stepKey: 'EXPLORE_WORKSPACE' },
];

export function findScoringAction(platformEventType: string) {
  return SCORING_ACTIONS.find((a) => a.platformEventType === platformEventType);
}
