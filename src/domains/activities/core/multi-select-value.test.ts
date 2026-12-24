import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  flattenMultiSelectTokens,
  freeTextMultiSelectTokens,
  projectCustomMultiSelectValue,
  recoverMultiSelectOptionIds,
  resolveWriteMultiSelectOptionIds,
} from './multi-select-value.js';

const SOLUTION = '90e245a9-b515-4063-959b-3516947b75af';
const CUSTOMER = '1c7239d8-c86e-4c91-a2a8-5f8653edd965';
const options = [
  { id: CUSTOMER, key: 'CUSTOMER', label: 'Customer' },
  { id: SOLUTION, key: 'SOLUTION_PARTNER', label: 'Solution Partner' },
];

const malformed =
  '["[\\"[\\\\\\"90e245a9-b515-4063-959b-3516947b75af\\\\\\"]\\"","\\"Customer\\"]","Solution Partner"]';

describe('custom multi-select values', () => {
  it('resolves option ids and labels on write', () => {
    assert.deepEqual(resolveWriteMultiSelectOptionIds([SOLUTION, 'Customer'], options), [
      SOLUTION,
      CUSTOMER,
    ]);
    assert.deepEqual(resolveWriteMultiSelectOptionIds('["Customer"]', options), [CUSTOMER]);
  });

  it('recovers nested escaped JSON into distinct option ids', () => {
    assert.deepEqual(recoverMultiSelectOptionIds(malformed, options), [SOLUTION, CUSTOMER]);
    assert.deepEqual(
      projectCustomMultiSelectValue({
        multiOptionIds: [],
        stringValue: malformed,
        options,
      }),
      [SOLUTION, CUSTOMER],
    );
  });

  it('prefers stored option ids over a leftover string value', () => {
    assert.deepEqual(
      projectCustomMultiSelectValue({
        multiOptionIds: [CUSTOMER],
        stringValue: malformed,
        options,
      }),
      [CUSTOMER],
    );
  });

  it('parses a JSON array string for fields without options', () => {
    assert.deepEqual(flattenMultiSelectTokens('["alpha","beta"]'), ['alpha', 'beta']);
    assert.deepEqual(freeTextMultiSelectTokens('["alpha","beta"]'), ['alpha', 'beta']);
  });

  it('rejects unknown labels when the field has options', () => {
    assert.throws(
      () => resolveWriteMultiSelectOptionIds(['Not A Real Option'], options),
      /Unknown option/,
    );
  });
});
