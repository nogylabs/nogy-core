import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLabelsOperatorWhere } from './field-filters.js';

describe('buildLabelsOperatorWhere (NGDEV-362-P1)', () => {
  it('containsAny → OR of array_contains', () => {
    const where = buildLabelsOperatorWhere('containsAny', ['a', 'b']);
    assert.deepEqual(where, {
      OR: [{ tags: { array_contains: ['a'] } }, { tags: { array_contains: ['b'] } }],
    });
  });

  it('containsAll → AND of array_contains', () => {
    const where = buildLabelsOperatorWhere('containsAll', ['a', 'b']);
    assert.deepEqual(where, {
      AND: [{ tags: { array_contains: ['a'] } }, { tags: { array_contains: ['b'] } }],
    });
  });

  it('containsNone → NOT any', () => {
    const where = buildLabelsOperatorWhere('containsNone', ['x']);
    assert.deepEqual(where, {
      NOT: { OR: [{ tags: { array_contains: ['x'] } }] },
    });
  });

  it('trims and drops empty values; empty → null', () => {
    assert.equal(buildLabelsOperatorWhere('containsAny', ['  ', '']), null);
    assert.deepEqual(buildLabelsOperatorWhere('containsAny', ['  Sample  ']), {
      OR: [{ tags: { array_contains: ['Sample'] } }],
    });
  });
});
