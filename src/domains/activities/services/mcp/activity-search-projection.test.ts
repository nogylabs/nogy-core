import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decodeMcpSearchCursor,
  projectActivitySearchRow,
} from './activity-search.service.js';

describe('projectActivitySearchRow (NGDEV-362-P1)', () => {
  const row = {
    id: 'a1',
    key: 'NGDEV-1',
    summary: 'Hello',
    description: 'long body',
    parentId: null,
    tags: ['alpha', 'beta'],
    updatedAt: new Date('2026-01-02T03:04:05.000Z'),
    workspace: { id: 'w1', slug: 'ngdev', name: 'NG Development' },
    activityType: { key: 'STORY', name: 'Story', icon: null, color: null },
    currentStatus: { key: 'IN_PROGRESS', name: 'In Progress', color: null, category: 'IN_PROGRESS' },
    assignee: { id: 'u1', email: 'a@example.com', fullName: 'Ann' },
    reporter: { id: 'u2', email: 'b@example.com', fullName: 'Bob' },
    priorityOption: { id: 'p1', key: 'HIGH', name: 'High', color: '#f00', weight: 3 },
  };

  it('projects default-like rich fields without description', () => {
    const out = projectActivitySearchRow(row, ['key', 'summary', 'status', 'activityType', 'labels', 'priority']);
    assert.equal(out.id, 'a1');
    assert.equal(out.key, 'NGDEV-1');
    assert.equal(out.summary, 'Hello');
    assert.equal(out.description, undefined);
    assert.deepEqual(out.status, {
      key: 'IN_PROGRESS',
      name: 'In Progress',
      category: 'IN_PROGRESS',
    });
    assert.deepEqual(out.activityType, { key: 'STORY', name: 'Story' });
    assert.deepEqual(out.labels, ['alpha', 'beta']);
    assert.equal((out.priority as any).key, 'HIGH');
  });

  it('supports legacy statusKey/typeKey aliases', () => {
    const out = projectActivitySearchRow(row, ['statusKey', 'typeKey', 'assigneeId']);
    assert.equal(out.statusKey, 'IN_PROGRESS');
    assert.equal(out.typeKey, 'STORY');
    assert.equal(out.assigneeId, 'u1');
  });

  it('attaches customFields map when requested', () => {
    const entry = {
      fieldId: 'f1',
      value: 'opt-1',
      fieldKey: 'BRAND_NAME',
      fieldName: 'Brand Name',
      fieldType: 'SINGLE_SELECT',
      optionLabel: 'Aira',
    };
    const map = new Map([['a1', [entry]]]);
    const out = projectActivitySearchRow(row, ['customFields'], map);
    assert.deepEqual(out.customFields, [entry]);
  });
});

describe('decodeMcpSearchCursor (NGDEV-362-P1)', () => {
  it('decodes legacy {value,id} as updatedAt cursor', () => {
    const raw = Buffer.from(JSON.stringify({ value: '2026-01-01T00:00:00.000Z', id: 'abc' })).toString(
      'base64',
    );
    const c = decodeMcpSearchCursor(raw);
    assert.deepEqual(c, {
      sortBy: 'updatedAt',
      value: '2026-01-01T00:00:00.000Z',
      id: 'abc',
    });
  });

  it('returns null for garbage', () => {
    assert.equal(decodeMcpSearchCursor('!!!'), null);
    assert.equal(decodeMcpSearchCursor(undefined), null);
  });
});
