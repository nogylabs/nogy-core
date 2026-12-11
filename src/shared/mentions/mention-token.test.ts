import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MENTION_TOKEN_PREFIX,
  buildActivityMentionToken,
  buildUserMentionToken,
  parseCanonicalMentionTokens,
  parseLegacyActivityMentionIds,
} from './mention-token.js';
import { diffCanonicalMentions } from './mention-diff.js';

const U1 = '11111111-1111-1111-1111-111111111111';
const U2 = '22222222-2222-2222-2222-222222222222';
const O1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const O2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const A1 = '33333333-3333-3333-3333-333333333333';

describe('mention-token', () => {
  it('builders emit nogy-mention prefix', () => {
    assert.match(buildUserMentionToken(U1, O1), new RegExp(`^\\{\\{${MENTION_TOKEN_PREFIX}:`));
    assert.match(buildActivityMentionToken(A1, O2), new RegExp(`^\\{\\{${MENTION_TOKEN_PREFIX}:`));
  });

  it('builds and parses user/activity canonical tokens', () => {
    const md = `${buildUserMentionToken(U1, O1)} hi ${buildActivityMentionToken(A1, O2)}`;
    const tokens = parseCanonicalMentionTokens(md);
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0].kind, 'user');
    assert.equal(tokens[0].targetId, U1);
    assert.equal(tokens[0].occurrenceId, O1);
    assert.equal(tokens[0].sideEffectEligible, true);
    assert.equal(tokens[1].kind, 'activity');
    assert.equal(tokens[1].targetId, A1);
  });

  it('still parses canonical nogira-mention (dual-read)', () => {
    const md = `{{nogira-mention:user:${U1}:${O1}}}`;
    const tokens = parseCanonicalMentionTokens(md);
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].targetId, U1);
    assert.equal(tokens[0].sideEffectEligible, true);
  });

  it('dedupes mixed old/new prefix with same occurrenceId', () => {
    const md = `{{nogira-mention:user:${U1}:${O1}}} {{nogy-mention:user:${U1}:${O1}}}`;
    const tokens = parseCanonicalMentionTokens(md);
    assert.equal(tokens.length, 1);
  });

  it('ignores raw @name and #KEY text', () => {
    assert.equal(parseCanonicalMentionTokens('@alice #NG-1 hello').length, 0);
  });

  it('does not treat legacy activity tokens as side-effect eligible via canonical parse', () => {
    const legacy =
      '{{nogira-mention:activity:33333333-3333-3333-3333-333333333333:ONB-1:Title:44444444-4444-4444-4444-444444444444}}';
    assert.equal(parseCanonicalMentionTokens(legacy).length, 0);
    assert.deepEqual(parseLegacyActivityMentionIds(legacy), [A1]);
  });

  it('parses legacy multi-field under nogy-mention prefix', () => {
    const legacy =
      '{{nogy-mention:activity:33333333-3333-3333-3333-333333333333:ONB-1:Title:44444444-4444-4444-4444-444444444444}}';
    assert.equal(parseCanonicalMentionTokens(legacy).length, 0);
    assert.deepEqual(parseLegacyActivityMentionIds(legacy), [A1]);
  });

  it('diffs added/removed users for episodes', () => {
    const prev = buildUserMentionToken(U1, O1);
    const next = `${buildUserMentionToken(U1, O1)} ${buildUserMentionToken(U2, O2)}`;
    const diff = diffCanonicalMentions(prev, next);
    assert.deepEqual(diff.addedUserIds, [U2]);
    assert.deepEqual(diff.retainedUserIds, [U1]);
    assert.deepEqual(diff.removedUserIds, []);
  });

  it('removing all occurrences ends presence without partial-add noise', () => {
    const prev = `${buildUserMentionToken(U1, O1)} ${buildUserMentionToken(U1, O2)}`;
    const next = 'cleared';
    const diff = diffCanonicalMentions(prev, next);
    assert.deepEqual(diff.removedUserIds, [U1]);
    assert.deepEqual(diff.addedUserIds, []);
  });
});
