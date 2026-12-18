import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activityDetailPath,
  boardPath,
  whiteboardPath,
  wikiPagePath,
  workspaceScreenPath,
} from './canonical-path.js';

describe('canonical readable paths', () => {
  it('shows the current workspace key on workspace screens', () => {
    assert.equal(workspaceScreenPath('ONBOARDING', '/insights'), '/workspaces/ONBOARDING/insights');
    assert.equal(workspaceScreenPath('ONBOARDING', '/activities'), '/workspaces/ONBOARDING/activities');
    assert.equal(workspaceScreenPath('ONBOARDING', '/plan'), '/workspaces/ONBOARDING/plan');
    assert.equal(workspaceScreenPath('ONBOARDING', '/whiteboards'), '/workspaces/ONBOARDING/whiteboards');
    assert.equal(workspaceScreenPath('ONBOARDING', '/forms'), '/workspaces/ONBOARDING/forms');
    assert.equal(workspaceScreenPath('ONBOARDING', '/settings'), '/workspaces/ONBOARDING/settings');
    assert.equal(workspaceScreenPath('ONBOARDING', '/archive'), '/workspaces/ONBOARDING/archive');
  });

  it('shows the current activity key on activity detail', () => {
    assert.equal(
      activityDetailPath('ONBOARDING', 'ONBOARDING-8'),
      '/workspaces/ONBOARDING/activities/ONBOARDING-8',
    );
  });

  it('keeps item route codes on wiki, board, and whiteboard URLs', () => {
    assert.equal(
      wikiPagePath('ONBOARDING', 'B2 placeholder prose', '7240567043c4'),
      '/workspaces/ONBOARDING/wiki/b2-placeholder-prose-7240567043c4',
    );
    assert.equal(
      boardPath('ONBOARDING', 'New board 3', 'd418349cb42b'),
      '/workspaces/ONBOARDING/boards/new-board-3-d418349cb42b',
    );
    assert.equal(
      boardPath('ONBOARDING', 'Board sub tasks', '135a9ba79f74'),
      '/workspaces/ONBOARDING/boards/board-sub-tasks-135a9ba79f74',
    );
    assert.equal(
      whiteboardPath('ONBOARDING', 'Architecture map', '9f9b50118bca'),
      '/workspaces/ONBOARDING/whiteboards/architecture-map-9f9b50118bca',
    );
  });
});
