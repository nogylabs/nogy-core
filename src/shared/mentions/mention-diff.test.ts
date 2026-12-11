import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { diffCanonicalMentions } from './mention-diff.js';

const U1 = '11111111-1111-1111-1111-111111111111';
const O1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

describe('mention-diff prefix rename', () => {
  it('prefix-only change on same user/occurrence is retained (no add/remove)', () => {
    const prev = `{{nogira-mention:user:${U1}:${O1}}}`;
    const next = `{{nogy-mention:user:${U1}:${O1}}}`;
    const diff = diffCanonicalMentions(prev, next);
    assert.deepEqual(diff.addedUserIds, []);
    assert.deepEqual(diff.removedUserIds, []);
    assert.deepEqual(diff.retainedUserIds, [U1]);
  });
});
