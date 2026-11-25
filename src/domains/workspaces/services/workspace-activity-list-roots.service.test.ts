import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRootsWhere,
  isWorkspaceListRoot,
} from './workspace-activity-list-roots.service.js';

const WS = 'ws-marketing';
const PMO = 'ws-pmo';

describe('buildRootsWhere (NG-779-P7 Part B)', () => {
  it('AND-combines filterWhere with parentId null OR parent other workspace', () => {
    const filterWhere = { workspaceId: WS, archivedAt: null };
    const where = buildRootsWhere(WS, filterWhere);
    assert.deepEqual(where, {
      AND: [
        filterWhere,
        {
          OR: [{ parentId: null }, { parent: { workspaceId: { not: WS } } }],
        },
      ],
    });
  });

  it('preserves nested filterWhere (Myself / type / status / q still narrow roots)', () => {
    const filterWhere = {
      workspaceId: WS,
      assigneeId: { in: ['user-1'] },
      activityType: { key: { in: ['TASK'] } },
    };
    const where = buildRootsWhere(WS, filterWhere) as { AND: unknown[] };
    assert.equal(where.AND[0], filterWhere);
  });
});

describe('isWorkspaceListRoot cases a–e (NG-779-P7)', () => {
  it('a: TASK in child WS with parent in Portfolio → IS root', () => {
    assert.equal(
      isWorkspaceListRoot({ workspaceId: WS, parentId: 'pmo-epic', parentWorkspaceId: PMO }),
      true,
    );
  });

  it('b: SUB_TASK whose parent is TASK in same WS → NOT root', () => {
    assert.equal(
      isWorkspaceListRoot({
        workspaceId: WS,
        parentId: 'mkt-task',
        parentWorkspaceId: WS,
      }),
      false,
    );
  });

  it('c: ATTENDEE with parentId null → IS root', () => {
    assert.equal(
      isWorkspaceListRoot({ workspaceId: WS, parentId: null, parentWorkspaceId: undefined }),
      true,
    );
  });

  it('d: SUB_TASK whose parent is in another workspace → IS root', () => {
    assert.equal(
      isWorkspaceListRoot({
        workspaceId: WS,
        parentId: 'foreign-parent',
        parentWorkspaceId: PMO,
      }),
      true,
    );
  });

  it('e: top-level / absolute orphan identical to old parentId IS NULL', () => {
    assert.equal(
      isWorkspaceListRoot({ workspaceId: PMO, parentId: null, parentWorkspaceId: undefined }),
      true,
    );
    assert.equal(
      isWorkspaceListRoot({
        workspaceId: PMO,
        parentId: 'same-ws-parent',
        parentWorkspaceId: PMO,
      }),
      false,
    );
  });

  it('missing parent row (broken FK) treated as outside → IS root', () => {
    assert.equal(
      isWorkspaceListRoot({
        workspaceId: WS,
        parentId: 'gone',
        parentWorkspaceId: null,
      }),
      true,
    );
  });
});
