import {
  distinctSideEffectTargets,
  firstOccurrenceIdForTarget,
  parseCanonicalMentionTokens,
  type CanonicalMentionToken,
} from './mention-token.js';

export type MentionDiff = {
  previousTokens: CanonicalMentionToken[];
  nextTokens: CanonicalMentionToken[];
  addedUserIds: string[];
  removedUserIds: string[];
  retainedUserIds: string[];
  addedActivityIds: string[];
  removedActivityIds: string[];
  retainedActivityIds: string[];
};

function setDiff(next: string[], prev: string[]): { added: string[]; removed: string[]; retained: string[] } {
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  const added = next.filter((id) => !prevSet.has(id));
  const removed = prev.filter((id) => !nextSet.has(id));
  const retained = next.filter((id) => prevSet.has(id));
  return { added, removed, retained };
}

export function diffCanonicalMentions(
  previousMarkdown: string | null | undefined,
  nextMarkdown: string | null | undefined,
): MentionDiff {
  const previousTokens = parseCanonicalMentionTokens(previousMarkdown);
  const nextTokens = parseCanonicalMentionTokens(nextMarkdown);
  const prevUsers = distinctSideEffectTargets(previousTokens, 'user');
  const nextUsers = distinctSideEffectTargets(nextTokens, 'user');
  const prevActs = distinctSideEffectTargets(previousTokens, 'activity');
  const nextActs = distinctSideEffectTargets(nextTokens, 'activity');
  const users = setDiff(nextUsers, prevUsers);
  const acts = setDiff(nextActs, prevActs);
  return {
    previousTokens,
    nextTokens,
    addedUserIds: users.added,
    removedUserIds: users.removed,
    retainedUserIds: users.retained,
    addedActivityIds: acts.added,
    removedActivityIds: acts.removed,
    retainedActivityIds: acts.retained,
  };
}

export function occurrenceForAddedTarget(
  diff: MentionDiff,
  kind: 'user' | 'activity',
  targetId: string,
): string | null {
  return firstOccurrenceIdForTarget(diff.nextTokens, kind, targetId);
}
