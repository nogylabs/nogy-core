import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeParentStoryStatusFromAgentTaskChildren } from './parent-status-propagation.js';

describe('computeParentStoryStatusFromAgentTaskChildren', () => {
  it('returns BLOCKED when any child is BUILD_FAILED or RELEASE_FAILED', () => {
    const result = computeParentStoryStatusFromAgentTaskChildren([
      { key: 'AG-1', statusKey: 'DONE' },
      { key: 'AG-2', statusKey: 'BUILD_FAILED' },
    ]);
    assert.equal(result.statusKey, 'BLOCKED');
    assert.equal(result.blockingChildKey, 'AG-2');
  });

  it('returns IN_PROGRESS when any child is implementing', () => {
    assert.equal(
      computeParentStoryStatusFromAgentTaskChildren([{ key: 'AG-1', statusKey: 'IMPLEMENTING' }]).statusKey,
      'IN_PROGRESS',
    );
  });

  it('returns IN_REVIEW when child is ready for review only', () => {
    assert.equal(
      computeParentStoryStatusFromAgentTaskChildren([{ key: 'AG-1', statusKey: 'READY_FOR_REVIEW' }]).statusKey,
      'IN_REVIEW',
    );
  });

  it('returns DONE when all children are DONE', () => {
    assert.equal(
      computeParentStoryStatusFromAgentTaskChildren([
        { key: 'AG-1', statusKey: 'DONE' },
        { key: 'AG-2', statusKey: 'DONE' },
      ]).statusKey,
      'DONE',
    );
  });

  it('returns IN_REVIEW when all children are terminal-ish but not all DONE', () => {
    assert.equal(
      computeParentStoryStatusFromAgentTaskChildren([
        { key: 'AG-1', statusKey: 'DONE' },
        { key: 'AG-2', statusKey: 'READY_FOR_REVIEW' },
      ]).statusKey,
      'IN_REVIEW',
    );
  });

  it('returns null when children are still in planning states', () => {
    assert.equal(
      computeParentStoryStatusFromAgentTaskChildren([{ key: 'AG-1', statusKey: 'PLANNING' }]).statusKey,
      null,
    );
  });
});
