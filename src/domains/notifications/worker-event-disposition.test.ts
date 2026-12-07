import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  settlePendingBatch,
  unhandledEventDispatchError,
  workerHandlesDomainEventType,
} from './worker-event-disposition.js';

describe('workerHandlesDomainEventType', () => {
  it('treats a future type as unhandled', () => {
    assert.equal(workerHandlesDomainEventType('FUTURE_UNKNOWN_EVENT'), false);
    assert.equal(unhandledEventDispatchError('FUTURE_UNKNOWN_EVENT'), 'Unhandled event type: FUTURE_UNKNOWN_EVENT');
  });

  it('treats catalog board events that have no emitter as unhandled', () => {
    for (const type of ['BOARD_CREATED', 'BOARD_DELETED', 'BOARD_SHARED']) {
      assert.equal(workerHandlesDomainEventType(type), false, type);
    }
  });

  it('keeps supported types on the handler path', () => {
    for (const type of [
      'FORM_SUBMISSION_CONFIRMATION',
      'ACTIVITY_ASSIGNED',
      'ACTIVITY_COMPLETED',
      'WORKSPACE_USER_ADDED',
      'BOARD_SHARED_WITH_USER',
      'NOTIFICATION_PIPELINE_TEST',
      'TAG_ACTIVITY_REFERENCE',
      'USER_MENTIONED',
      'SPRINT_STARTED',
      'SPRINT_COMPLETED',
      'SPRINT_ACTIVITY_ADDED_TO_SPRINT',
      'SPRINT_ACTIVITY_REMOVED_FROM_SPRINT',
    ]) {
      assert.equal(workerHandlesDomainEventType(type), true, type);
    }
  });
});

describe('settlePendingBatch', () => {
  it('clears ten unknown events and leaves the supported one for the next tick', () => {
    const pending = [
      ...Array.from({ length: 10 }, (_, index) => ({ id: `u${index}`, type: 'FUTURE_UNKNOWN_EVENT' })),
      { id: 'form', type: 'FORM_SUBMISSION_CONFIRMATION' },
    ];
    const first = settlePendingBatch(pending, 10);
    assert.equal(first.unhandled.length, 10);
    assert.equal(first.handled.length, 0);
    assert.deepEqual(first.remaining.map((row) => row.id), ['form']);
    for (const row of first.unhandled) {
      assert.equal(row.type, 'FUTURE_UNKNOWN_EVENT');
    }

    const second = settlePendingBatch(first.remaining, 10);
    assert.equal(second.handled.length, 1);
    assert.equal(second.handled[0].type, 'FORM_SUBMISSION_CONFIRMATION');
    assert.equal(second.unhandled.length, 0);
    assert.equal(second.remaining.length, 0);
  });

  it('handles known rows in a mixed batch and does not keep unknown rows pending', () => {
    const pending = [
      { id: '1', type: 'SPRINT_STARTED' },
      { id: '2', type: 'SPRINT_COMPLETED' },
      { id: '3', type: 'ACTIVITY_ASSIGNED' },
      { id: '4', type: 'BOARD_CREATED' },
      { id: '5', type: 'FORM_SUBMISSION_CONFIRMATION' },
      { id: '6', type: 'SPRINT_ACTIVITY_ADDED_TO_SPRINT' },
      { id: '7', type: 'ACTIVITY_COMPLETED' },
      { id: '8', type: 'BOARD_DELETED' },
      { id: '9', type: 'BOARD_SHARED' },
      { id: '10', type: 'FORM_SUBMISSION_CONFIRMATION' },
    ];
    const tick = settlePendingBatch(pending, 10);
    assert.deepEqual(tick.unhandled.map((row) => row.id), ['4', '8', '9']);
    assert.deepEqual(tick.handled.map((row) => row.id), ['1', '2', '3', '5', '6', '7', '10']);
    assert.equal(tick.remaining.length, 0);
  });
});
