import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/** Mirrors allocateNextActivityKey formatting (no DB). */
function formatActivityKey(workspaceSlug: string, lastNumber: bigint): string {
  return `${workspaceSlug}-${lastNumber.toString()}`;
}

describe('activity key format (NG-734-P9)', () => {
  it('formats slug and bigint suffix without padding', () => {
    assert.equal(formatActivityKey('PERF', 1n), 'PERF-1');
    assert.equal(formatActivityKey('ABC', 42n), 'ABC-42');
    assert.equal(formatActivityKey('WS', 1000n), 'WS-1000');
  });
});
