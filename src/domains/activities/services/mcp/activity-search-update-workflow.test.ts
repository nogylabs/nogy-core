/**
 * NGDEV-362-P2 — documents + unit-validates the agent recipe:
 * searchActivities(fields: labels) → merge labels → updateActivityFields({ tags/labels }) → verify.
 *
 * Integration against a live stack is covered by local deploy smoke; this file locks the merge recipe.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { projectActivitySearchRow } from './activity-search.service.js';

/** Client-side label add (Q362.P2.S2 = A). Concurrent edits can still race. */
export function mergeLabels(existing: string[] | undefined, toAdd: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of [...(existing ?? []), ...toAdd]) {
    const t = typeof v === 'string' ? v.trim() : '';
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

describe('search → update → verify label merge recipe (NGDEV-362-P2)', () => {
  it('preserves existing labels and adds new ones without duplicates', () => {
    const hit = projectActivitySearchRow(
      {
        id: 'a1',
        key: 'NGDEV-1',
        summary: 'x',
        tags: ['keep-me', 'group-a'],
        activityType: { key: 'TASK', name: 'Task' },
        currentStatus: { key: 'TODO', name: 'To Do', category: 'TODO' },
      },
      ['key', 'labels'],
    );
    const next = mergeLabels(hit.labels as string[], ['group-a', 'group-b']);
    assert.deepEqual(next, ['keep-me', 'group-a', 'group-b']);
  });

  it('reports per-activity outcomes independently (recipe shape)', () => {
    const activities = [
      { id: 'ok-1', labels: ['a'] },
      { id: 'fail-1', labels: ['a'] },
    ];
    const results = activities.map((a) => {
      try {
        if (a.id === 'fail-1') throw new Error('simulated update failure');
        return { activityId: a.id, ok: true as const, labels: mergeLabels(a.labels, ['b']) };
      } catch (e: any) {
        return { activityId: a.id, ok: false as const, error: e.message };
      }
    });
    assert.equal(results[0].ok, true);
    assert.deepEqual((results[0] as any).labels, ['a', 'b']);
    assert.equal(results[1].ok, false);
    assert.match((results[1] as any).error, /simulated/);
  });
});
