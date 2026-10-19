import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const MENTION_DIV_RE =
  /<div[^>]*data-nogira-mention="(activity|wiki|whiteboard)"[^>]*><\/div>/gi;
const PLAIN_ACTIVITY_KEY_RE = /\b[A-Z][A-Z0-9]*-\d+\b/g;

function stripMentionBlocks(markdown: string): string {
  return markdown.replace(MENTION_DIV_RE, '');
}

function parseMentionBlockCount(markdown: string): number {
  const re = new RegExp(MENTION_DIV_RE.source, 'gi');
  let count = 0;
  while (re.exec(markdown) !== null) count += 1;
  return count;
}

function plainActivityKeysOutsideMentions(markdown: string): string[] {
  const stripped = stripMentionBlocks(markdown);
  const keys = new Set<string>();
  let match: RegExpExecArray | null;
  const re = new RegExp(PLAIN_ACTIVITY_KEY_RE.source, 'g');
  while ((match = re.exec(stripped)) !== null) {
    keys.add(match[0]);
  }
  return [...keys];
}

describe('editor mention guard (NG-719-P5)', () => {
  it('counts explicit mention div blocks only', () => {
    const md =
      'Intro\n\n<div data-nogira-mention="activity" data-activity-id="a1" data-activity-key="SCO-2" data-activity-title="OAuth" data-workspace-id="w1" class="nogira-mention-activity"></div>';
    assert.equal(parseMentionBlockCount(md), 1);
  });

  it('plain NG-123 / KEY-1 text does not count as mention blocks', () => {
    const md = 'See activity SCO-2 for progress on NG-123 without a mention node.';
    assert.equal(parseMentionBlockCount(md), 0);
    assert.deepEqual(plainActivityKeysOutsideMentions(md).sort(), ['NG-123', 'SCO-2']);
  });
});
