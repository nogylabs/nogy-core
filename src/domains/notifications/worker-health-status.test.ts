import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyMode, type HeartbeatRow } from './worker-health-status.js';

const now = 1_000_000;
const staleMs = 45_000;
const required = new Set(['email', 'notification']);

function row(over: Partial<HeartbeatRow> = {}): HeartbeatRow {
  return {
    instanceId: 'a',
    modes: 'email,notification',
    lastHeartbeatAt: new Date(now - 1_000),
    lastQueueError: null,
    ...over,
  };
}

describe('worker health status', () => {
  it('is online while a fresh heartbeat has no queue error', () => {
    assert.equal(classifyMode('email', [row()], required, now, staleMs), 'online');
  });

  it('is degraded when the fresh heartbeat reports a queue error', () => {
    assert.equal(classifyMode('email', [row({ lastQueueError: 'db' })], required, now, staleMs), 'degraded');
  });

  it('is offline when a required mode has only a stale heartbeat', () => {
    assert.equal(
      classifyMode('notification', [row({ lastHeartbeatAt: new Date(now - 60_000) })], required, now, staleMs),
      'offline',
    );
    assert.equal(classifyMode('email', [], required, now, staleMs), 'offline');
  });

  it('keeps an unimplemented mode unknown', () => {
    assert.equal(classifyMode('automation', [], required, now, staleMs), 'unknown');
  });
});
