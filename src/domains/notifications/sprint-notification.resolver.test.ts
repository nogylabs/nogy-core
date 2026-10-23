import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectSprintRecipientIds,
  sprintNotificationCopy,
  SPRINT_ACTOR_EXCLUDED,
  SPRINT_NO_RECIPIENTS,
} from './sprint-notification.resolver.js';

const catalog = (on: string[]) => (key: string) => on.includes(key);

describe('collectSprintRecipientIds', () => {
  it('notifies distinct reporters and assignees on sprint complete and drops the actor', () => {
    const selected = collectSprintRecipientIds({
      enabled: catalog(['reporter', 'assignee', 'managers']),
      actorUserId: 'manager-1',
      ownerUserId: 'owner-1',
      managerIds: ['manager-1'],
      people: [
        { reporterId: 'reporter-1', assigneeId: 'assignee-1' },
        { reporterId: 'reporter-1', assigneeId: 'assignee-2' },
        { reporterId: 'manager-1', assigneeId: 'assignee-1' },
      ],
    });
    assert.deepEqual(selected.ids.sort(), ['assignee-1', 'assignee-2', 'reporter-1']);
  });

  it('uses managers and the workspace owner for sprint start when those keys are on', () => {
    const selected = collectSprintRecipientIds({
      enabled: catalog(['managers', 'owner']),
      actorUserId: 'owner-1',
      ownerUserId: 'owner-1',
      managerIds: ['manager-1', 'manager-2'],
      people: [{ reporterId: 'reporter-1', assigneeId: 'assignee-1' }],
    });
    assert.deepEqual(selected.ids.sort(), ['manager-1', 'manager-2']);
  });

  it('sends nothing for add and remove while every matrix key is off', () => {
    const selected = collectSprintRecipientIds({
      enabled: catalog([]),
      actorUserId: 'actor-1',
      ownerUserId: 'owner-1',
      managerIds: ['manager-1'],
      people: [{ reporterId: 'reporter-1', assigneeId: 'assignee-1' }],
      affectedUserId: 'assignee-1',
    });
    assert.deepEqual(selected.ids, []);
    assert.equal(selected.emptyReason, SPRINT_NO_RECIPIENTS);
  });

  it('records actor exclusion when the only enabled recipient is the actor', () => {
    const selected = collectSprintRecipientIds({
      enabled: catalog(['owner']),
      actorUserId: 'owner-1',
      ownerUserId: 'owner-1',
      managerIds: [],
      people: [],
    });
    assert.deepEqual(selected.ids, []);
    assert.equal(selected.emptyReason, SPRINT_ACTOR_EXCLUDED);
  });
});

describe('sprintNotificationCopy', () => {
  it('links start and complete to the board story and add or remove to the activity', () => {
    const started = sprintNotificationCopy({
      type: 'SPRINT_STARTED',
      sprintName: 'Week 12',
      boardName: 'Delivery',
      workspaceName: 'Onboarding Desk',
    });
    assert.equal(started.subject, 'Week 12 started');
    assert.equal(started.ctaLabel, 'Open board');

    const added = sprintNotificationCopy({
      type: 'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
      sprintName: 'Week 12',
      boardName: 'Delivery',
      workspaceName: 'Onboarding Desk',
      activityKey: 'ONBOARDING-3',
      activitySummary: 'Write the brief',
    });
    assert.equal(added.subject, 'ONBOARDING-3 added to Week 12');
    assert.equal(added.ctaLabel, 'View activity');
    assert.match(added.introInnerHtml, /Write the brief/);
  });
});
