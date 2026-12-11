/**
 * Canonical tagging tokens for user mentions and activity references.
 * Side effects require occurrenceId. Legacy multi-field activity tokens are parseable
 * for identity only and must not trigger notification/relationship intents.
 *
 * Emitters write `nogy-mention`. Parsers dual-read `nogira-mention` for one release
 * (legacy prefix — remove next release).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canonical emit prefix. */
export const MENTION_TOKEN_PREFIX = 'nogy-mention';
/** Legacy read prefix — remove next release. */
export const LEGACY_MENTION_TOKEN_PREFIX = 'nogira-mention';

/** Non-capturing: keeps kind/target/occurrence capture indices stable. */
const PREFIX_GROUP = '(?:nogy|nogira)-mention';

/** Canonical form: {{nogy-mention|nogira-mention:user|activity:<targetId>:<occurrenceId>}} */
export const CANONICAL_MENTION_TOKEN_RE = new RegExp(
  `\\{\\{${PREFIX_GROUP}:(user|activity):([0-9a-fA-F-]{36}):([0-9a-fA-F-]{36})\\}\\}`,
  'g',
);

/** Legacy wiki/activity token without occurrenceId (render-only). */
export const LEGACY_ACTIVITY_MENTION_TOKEN_RE = new RegExp(
  `\\{\\{${PREFIX_GROUP}:activity:([^:{}]+):([^:{}]+):([^:{}]+):([^:{}]+)(?::([^:]*):([^:]*):([^:]*):([^:]*):([^:]*))?\\}\\}`,
  'g',
);

export type MentionKind = 'user' | 'activity';

export type CanonicalMentionToken = {
  kind: MentionKind;
  targetId: string;
  occurrenceId: string;
  /** False for legacy activity tokens parsed without occurrenceId. */
  sideEffectEligible: boolean;
  raw: string;
};

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function buildUserMentionToken(userId: string, occurrenceId: string): string {
  if (!isUuid(userId) || !isUuid(occurrenceId)) {
    throw new Error('user mention token requires UUID userId and occurrenceId');
  }
  return `{{${MENTION_TOKEN_PREFIX}:user:${userId}:${occurrenceId}}}`;
}

export function buildActivityMentionToken(activityId: string, occurrenceId: string): string {
  if (!isUuid(activityId) || !isUuid(occurrenceId)) {
    throw new Error('activity mention token requires UUID activityId and occurrenceId');
  }
  return `{{${MENTION_TOKEN_PREFIX}:activity:${activityId}:${occurrenceId}}}`;
}

export function parseCanonicalMentionTokens(markdown: string | null | undefined): CanonicalMentionToken[] {
  if (!markdown) return [];
  const out: CanonicalMentionToken[] = [];
  const seenOccurrence = new Set<string>();
  const re = new RegExp(CANONICAL_MENTION_TOKEN_RE.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    const kind = match[1] as MentionKind;
    const targetId = match[2];
    const occurrenceId = match[3];
    if (!isUuid(targetId) || !isUuid(occurrenceId)) continue;
    if (seenOccurrence.has(occurrenceId)) continue;
    seenOccurrence.add(occurrenceId);
    out.push({
      kind,
      targetId,
      occurrenceId,
      sideEffectEligible: true,
      raw: match[0],
    });
  }
  return out;
}

/** Legacy activity ids present without occurrence — identity only, never side-effect. */
export function parseLegacyActivityMentionIds(markdown: string | null | undefined): string[] {
  if (!markdown) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const re = new RegExp(LEGACY_ACTIVITY_MENTION_TOKEN_RE.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    const activityId = match[1];
    if (!isUuid(activityId) || seen.has(activityId)) continue;
    // Skip if this span is already a canonical two-UUID token (regex may overlap loosely).
    if (
      isUuid(match[2] ?? '') &&
      match[0].match(new RegExp(`^\\{\\{${PREFIX_GROUP}:activity:[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}\\}\\}$`))
    ) {
      continue;
    }
    seen.add(activityId);
    ids.push(activityId);
  }
  return ids;
}

export function distinctSideEffectTargets(
  tokens: CanonicalMentionToken[],
  kind: MentionKind,
): string[] {
  const set = new Set<string>();
  for (const t of tokens) {
    if (t.kind === kind && t.sideEffectEligible) set.add(t.targetId);
  }
  return [...set];
}

export function firstOccurrenceIdForTarget(
  tokens: CanonicalMentionToken[],
  kind: MentionKind,
  targetId: string,
): string | null {
  for (const t of tokens) {
    if (t.kind === kind && t.targetId === targetId && t.sideEffectEligible) return t.occurrenceId;
  }
  return null;
}
