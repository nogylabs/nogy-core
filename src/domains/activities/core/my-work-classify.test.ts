import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MY_WORK_COLUMN_PREFS,
  mergeColumnPrefs,
  primaryMyWorkColumn,
  waitingMappedKeys,
  type ClassifyContext,
  type MyWorkClassifyInput,
  type StatusCatalogEntry,
} from './my-work-classify.js';

const catalog: StatusCatalogEntry[] = [
  { key: 'TODO', category: 'TODO' },
  { key: 'OPEN', category: 'TODO' },
  { key: 'IN_PROGRESS', category: 'IN_PROGRESS' },
  { key: 'REOPENED', category: 'IN_PROGRESS' },
  { key: 'IN_REVIEW', category: 'IN_PROGRESS' },
  { key: 'BLOCKED', category: 'BLOCKED' },
  { key: 'ON_HOLD', category: 'BLOCKED' },
  { key: 'WAITING', category: 'WAITING' },
  { key: 'DONE', category: 'DONE' },
];

const me = 'user-me';
const other = 'user-other';
const todayStartUtc = new Date('2026-11-11T00:00:00.000Z');
const completedSince = new Date('2026-11-04T00:00:00.000Z');

function ctx(over?: Partial<ClassifyContext>): ClassifyContext {
  return {
    viewerUserId: me,
    prefs: mergeColumnPrefs(DEFAULT_MY_WORK_COLUMN_PREFS),
    catalog,
    todayStartUtc,
    completedSince,
    ...over,
  };
}

function base(over: Partial<MyWorkClassifyInput> = {}): MyWorkClassifyInput {
  return {
    id: 'a1',
    assigneeId: me,
    reporterId: me,
    statusKey: 'TODO',
    statusCategory: 'TODO',
    dueDate: null,
    completedAt: null,
    archivedAt: null,
    priorityKey: null,
    priorityWeight: null,
    ...over,
  };
}

describe('my-work-classify', () => {
  it('places completed within 7d into recentlyCompleted (assigned or reported)', () => {
    assert.equal(
      primaryMyWorkColumn(
        base({
          statusKey: 'DONE',
          statusCategory: 'DONE',
          completedAt: new Date('2026-11-10T12:00:00.000Z'),
          assigneeId: me,
        }),
        ctx(),
      ),
      'recentlyCompleted',
    );
    assert.equal(
      primaryMyWorkColumn(
        base({
          statusKey: 'DONE',
          statusCategory: 'DONE',
          completedAt: new Date('2026-11-10T12:00:00.000Z'),
          assigneeId: other,
          reporterId: me,
        }),
        ctx(),
      ),
      'recentlyCompleted',
    );
  });

  it('never puts BLOCKED into waiting — needsAttention wins', () => {
    assert.equal(
      primaryMyWorkColumn(
        base({ statusKey: 'BLOCKED', statusCategory: 'BLOCKED', assigneeId: me }),
        ctx(),
      ),
      'needsAttention',
    );
  });

  it('strips blocked statuses from waiting mapped keys', () => {
    const prefs = mergeColumnPrefs({
      waiting: { statusKeys: ['WAITING', 'BLOCKED', 'IN_REVIEW'] },
    });
    assert.deepEqual(waitingMappedKeys(prefs, catalog).sort(), ['IN_REVIEW', 'WAITING'].sort());
  });

  it('hybrid waiting: delegated reported-by-me assigned-to-other', () => {
    assert.equal(
      primaryMyWorkColumn(
        base({
          statusKey: 'IN_PROGRESS',
          statusCategory: 'IN_PROGRESS',
          reporterId: me,
          assigneeId: other,
        }),
        ctx(),
      ),
      'waiting',
    );
  });

  it('hybrid waiting: assigned mapped waiting status (IN_REVIEW — not also in Needs Attention)', () => {
    // Default needsAttention is BLOCKED/ON_HOLD only; IN_REVIEW is waiting-only under defaults.
    assert.equal(
      primaryMyWorkColumn(
        base({ statusKey: 'IN_REVIEW', statusCategory: 'IN_PROGRESS', assigneeId: me }),
        ctx(),
      ),
      'waiting',
    );
  });

  it('active vs ready by mapped status with unique precedence', () => {
    assert.equal(
      primaryMyWorkColumn(
        base({ statusKey: 'IN_PROGRESS', statusCategory: 'IN_PROGRESS', assigneeId: me }),
        ctx(),
      ),
      'activeWork',
    );
    assert.equal(
      primaryMyWorkColumn(base({ statusKey: 'TODO', statusCategory: 'TODO', assigneeId: me }), ctx()),
      'readyToStart',
    );
  });

  it('overdue assigned activity is needsAttention', () => {
    assert.equal(
      primaryMyWorkColumn(
        base({
          statusKey: 'IN_PROGRESS',
          statusCategory: 'IN_PROGRESS',
          dueDate: new Date('2026-11-01T00:00:00.000Z'),
        }),
        ctx(),
      ),
      'needsAttention',
    );
  });
});
