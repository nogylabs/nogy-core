import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  capFieldOptions,
  presentMcpFieldValue,
  toMcpActivityFieldValue,
  toMcpSearchCustomField,
  type StoredMcpFieldValue,
} from './mcp-field-value.js';
import { mergeApplicableFieldRefs } from './workspace-field-catalog.js';

function row(partial: Partial<StoredMcpFieldValue> & Pick<StoredMcpFieldValue, 'fieldId'>): StoredMcpFieldValue {
  return {
    activityId: 'act-1',
    stringValue: null,
    textValue: null,
    numberValue: null,
    boolValue: null,
    dateValue: null,
    dateTimeValue: null,
    urlValue: null,
    optionId: null,
    userId: null,
    field: null,
    option: null,
    user: null,
    multiOptions: [],
    multiUsers: [],
    ...partial,
  };
}

describe('MCP field value labels (NG-780)', () => {
  it('keeps the option id and adds the definition name and option label', () => {
    const stored = row({
      fieldId: 'field-1',
      optionId: 'opt-1',
      stringValue: 'ignored-when-option-set',
      field: { key: 'BRAND_NAME', name: 'Brand Name', type: 'SINGLE_SELECT' },
      option: { id: 'opt-1', key: 'AIRA', label: 'Aira' },
    });
    const search = toMcpSearchCustomField(stored);
    assert.equal(search.value, 'opt-1');
    assert.equal(search.fieldKey, 'BRAND_NAME');
    assert.equal(search.fieldName, 'Brand Name');
    assert.equal(search.fieldType, 'SINGLE_SELECT');
    assert.equal(search.optionLabel, 'Aira');
    assert.deepEqual(search.options, [{ id: 'opt-1', key: 'AIRA', label: 'Aira' }]);
  });

  it('does not invent a label when the option row is missing', () => {
    const search = toMcpSearchCustomField(
      row({
        fieldId: 'field-1',
        optionId: 'opt-gone',
        field: { key: 'BRAND_NAME', name: 'Brand Name', type: 'SINGLE_SELECT' },
        option: null,
      }),
    );
    assert.equal(search.value, 'opt-gone');
    assert.equal(search.optionLabel, null);
    assert.deepEqual(search.options, [{ id: 'opt-gone', key: null, label: null }]);
  });

  it('returns id/label pairs for multi-select in orderIndex order', () => {
    const search = toMcpSearchCustomField(
      row({
        fieldId: 'field-2',
        field: { key: 'TAGS', name: 'Tags', type: 'MULTI_SELECT' },
        multiOptions: [
          { optionId: 'b', orderIndex: 2, option: { id: 'b', key: 'B', label: 'Beta' } },
          { optionId: 'a', orderIndex: 0, option: null },
          { optionId: 'c', orderIndex: 1, option: { id: 'c', key: 'C', label: 'Gamma' } },
        ],
      }),
    );
    assert.deepEqual(search.value, ['a', 'c', 'b']);
    assert.equal(search.optionLabel, null);
    assert.deepEqual(search.options, [
      { id: 'a', key: null, label: null },
      { id: 'c', key: 'C', label: 'Gamma' },
      { id: 'b', key: 'B', label: 'Beta' },
    ]);
  });

  it('projects a JSON multi-select string value as option ids', () => {
    const search = toMcpSearchCustomField(
      row({
        fieldId: 'field-account-type',
        stringValue: '["1c7239d8-c86e-4c91-a2a8-5f8653edd965"]',
        field: {
          key: 'CF_ACCOUNT_TYPE',
          name: 'Account Type',
          type: 'MULTI_SELECT',
          options: [
            {
              id: '1c7239d8-c86e-4c91-a2a8-5f8653edd965',
              key: 'CUSTOMER',
              label: 'Customer',
            },
          ],
        },
      }),
    );
    assert.deepEqual(search.value, ['1c7239d8-c86e-4c91-a2a8-5f8653edd965']);
    assert.deepEqual(search.options, [
      {
        id: '1c7239d8-c86e-4c91-a2a8-5f8653edd965',
        key: 'CUSTOMER',
        label: 'Customer',
      },
    ]);
  });

  it('leaves a null select as null without an options list', () => {
    const presented = presentMcpFieldValue(
      row({
        fieldId: 'field-1',
        field: { key: 'BRAND_NAME', name: 'Brand Name', type: 'SINGLE_SELECT' },
      }),
    );
    assert.equal(presented.optionLabel, null);
    assert.equal(presented.options, undefined);
  });

  it('adds the user name without changing the user id value', () => {
    const search = toMcpSearchCustomField(
      row({
        fieldId: 'field-3',
        userId: 'user-1',
        field: { key: 'REVIEWER', name: 'Reviewer', type: 'USER_SINGLE' },
        user: { id: 'user-1', email: 'a@example.com', fullName: 'Ada' },
      }),
    );
    assert.equal(search.value, 'user-1');
    assert.equal(search.optionLabel, null);
    assert.deepEqual(search.users, [{ id: 'user-1', fullName: 'Ada', email: 'a@example.com' }]);
  });

  it('keeps activity scalar columns and adds labels', () => {
    const created = new Date('2026-11-29T00:00:00.000Z');
    const activity = toMcpActivityFieldValue({
      ...row({
        fieldId: 'field-1',
        optionId: 'opt-1',
        field: { key: 'BRAND_NAME', name: 'Brand Name', type: 'SINGLE_SELECT' },
        option: { id: 'opt-1', key: 'AIRA', label: 'Aira' },
      }),
      id: 'val-1',
      createdAt: created,
      updatedAt: created,
    });
    assert.equal(activity.optionId, 'opt-1');
    assert.equal(activity.fieldName, 'Brand Name');
    assert.equal(activity.optionLabel, 'Aira');
    assert.equal(activity.createdAt, created);
  });

  it('caps inline options and flags truncation', () => {
    const capped = capFieldOptions(['a', 'b', 'c'], 2);
    assert.deepEqual(capped.options, ['a', 'b']);
    assert.equal(capped.truncated, true);
    assert.equal(capFieldOptions(['a']).truncated, false);
  });
});

describe('workspace applicable field order (NG-780)', () => {
  it('keeps scheme, then screen-only, then form-only, and records every source', () => {
    const refs = mergeApplicableFieldRefs({
      schemeFieldIds: ['scheme-1', ''],
      screenFieldIds: ['scheme-1', 'screen-only'],
      formFieldIds: ['screen-only', 'form-only', 'form-only'],
    });
    assert.deepEqual(
      refs.map((r) => r.id),
      ['scheme-1', 'screen-only', 'form-only'],
    );
    assert.deepEqual(refs[0].sources, ['scheme', 'screen']);
    assert.deepEqual(refs[1].sources, ['screen', 'form']);
    assert.deepEqual(refs[2].sources, ['form']);
  });
});
