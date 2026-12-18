import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adminCreatableRoles, adminUserAllowedActions, canAdminManageUser } from './global-role.policies.js';

describe('canAdminManageUser (NGDEV-469 / NGDEV-461-P8)', () => {
  it('SYSTEM_ADMIN may change anything', () => {
    assert.equal(canAdminManageUser({ actorRole: 'SYSTEM_ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, change: { password: true } }).ok, true);
  });
  it('ADMIN may only archive / restore a SYSTEM_ADMIN', () => {
    const denied = [{ password: true }, { email: true }, { profile: true }, { globalRole: true }, { anonymize: true }, {}, { lifecycle: true, password: true }];
    for (const change of denied) {
      assert.equal(canAdminManageUser({ actorRole: 'ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, change }).ok, false, JSON.stringify(change));
    }
    assert.equal(canAdminManageUser({ actorRole: 'ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, change: { lifecycle: true } }).ok, true);
  });
  it('ADMIN may not change own email/role/password/lifecycle/delete through admin routes', () => {
    for (const change of [{ email: true }, { globalRole: true }, { password: true }, { lifecycle: true }, { anonymize: true }]) {
      assert.equal(canAdminManageUser({ actorRole: 'ADMIN', targetRole: 'ADMIN', isSelf: true, change }).ok, false);
    }
    assert.equal(canAdminManageUser({ actorRole: 'ADMIN', targetRole: 'ADMIN', isSelf: true, change: { profile: true } }).ok, true);
  });
  it('ADMIN fully manages other USER and ADMIN accounts', () => {
    for (const targetRole of ['USER', 'ADMIN', 'CUSTOMER']) {
      for (const change of [{ password: true }, { email: true }, { globalRole: true }, { lifecycle: true }, { anonymize: true }, { profile: true }]) {
        assert.equal(canAdminManageUser({ actorRole: 'ADMIN', targetRole, isSelf: false, change }).ok, true, `${targetRole} ${JSON.stringify(change)}`);
      }
    }
  });
  it('USER is never allowed', () => {
    assert.equal(canAdminManageUser({ actorRole: 'USER', targetRole: 'USER', isSelf: false, change: {} }).ok, false);
  });
});

describe('adminCreatableRoles', () => {
  it('ADMIN never gets SYSTEM_ADMIN', () => {
    assert.deepEqual(adminCreatableRoles('SYSTEM_ADMIN'), ['USER', 'ADMIN', 'SYSTEM_ADMIN', 'CUSTOMER']);
    assert.deepEqual(adminCreatableRoles('ADMIN'), ['USER', 'ADMIN', 'CUSTOMER']);
    assert.deepEqual(adminCreatableRoles('USER'), []);
  });
});

describe('adminUserAllowedActions (NGDEV-461-P7/P8)', () => {
  it('SYSTEM_ADMIN → other SYSTEM_ADMIN: everything', () => {
    const a = adminUserAllowedActions({ actorRole: 'SYSTEM_ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, targetLifecycle: 'ACTIVE' });
    assert.equal(a.edit, true);
    assert.equal(a.setPassword, true);
    assert.equal(a.changeOrigin, true);
    assert.deepEqual(a.assignableRoles, ['USER', 'ADMIN', 'SYSTEM_ADMIN', 'CUSTOMER']);
    assert.equal(a.archive, true);
    assert.equal(a.anonymize, true);
  });

  it('SYSTEM_ADMIN → self: no archive/anonymize', () => {
    const a = adminUserAllowedActions({ actorRole: 'SYSTEM_ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: true, targetLifecycle: 'ACTIVE' });
    assert.equal(a.edit, true);
    assert.equal(a.archive, false);
    assert.equal(a.anonymize, false);
  });

  it('ADMIN → active SYSTEM_ADMIN: archive only, with lockedReason', () => {
    const a = adminUserAllowedActions({ actorRole: 'ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, targetLifecycle: 'ACTIVE' });
    assert.equal(a.edit, false);
    assert.equal(a.editEmail, false);
    assert.equal(a.setPassword, false);
    assert.equal(a.sendPasswordReset, false);
    assert.deepEqual(a.assignableRoles, []);
    assert.equal(a.archive, true);
    assert.equal(a.restore, false);
    assert.equal(a.anonymize, false);
    assert.ok(a.lockedReason);
  });

  it('ADMIN → archived SYSTEM_ADMIN: restore only', () => {
    const a = adminUserAllowedActions({ actorRole: 'ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, targetLifecycle: 'ARCHIVED' });
    assert.equal(a.restore, true);
    assert.equal(a.archive, false);
    assert.equal(a.anonymize, false);
  });

  it('last active SYSTEM_ADMIN and SYSTEM-origin accounts cannot be archived or deleted', () => {
    const last = adminUserAllowedActions({ actorRole: 'ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, targetLifecycle: 'ACTIVE', isLastActiveSystemAdmin: true });
    assert.equal(last.archive, false);
    const bootstrap = adminUserAllowedActions({ actorRole: 'SYSTEM_ADMIN', targetRole: 'SYSTEM_ADMIN', isSelf: false, targetLifecycle: 'ACTIVE', targetOrigin: 'SYSTEM' });
    assert.equal(bootstrap.archive, false);
    assert.equal(bootstrap.anonymize, false);
    assert.equal(bootstrap.edit, true);
  });

  it('ADMIN → USER / ADMIN: full management, no origin change', () => {
    for (const targetRole of ['USER', 'ADMIN', 'CUSTOMER']) {
      const a = adminUserAllowedActions({ actorRole: 'ADMIN', targetRole, isSelf: false, targetLifecycle: 'ACTIVE' });
      assert.equal(a.editFullName, true);
      assert.equal(a.editEmail, true);
      assert.equal(a.setPassword, true);
      assert.equal(a.sendPasswordReset, true);
      assert.equal(a.changeOrigin, false);
      assert.deepEqual(a.assignableRoles, ['USER', 'ADMIN', 'CUSTOMER']);
      assert.equal(a.archive, true);
      assert.equal(a.anonymize, true);
      assert.equal(a.lockedReason, null);
    }
  });

  it('ADMIN → self: only edit + editFullName', () => {
    const a = adminUserAllowedActions({ actorRole: 'ADMIN', targetRole: 'ADMIN', isSelf: true, targetLifecycle: 'ACTIVE' });
    assert.equal(a.edit, true);
    assert.equal(a.editFullName, true);
    assert.equal(a.editEmail, false);
    assert.equal(a.setPassword, false);
    assert.equal(a.archive, false);
    assert.equal(a.anonymize, false);
    assert.match(a.lockedReason || '', /My account/i);
  });

  it('ANONYMIZED target → all false', () => {
    const a = adminUserAllowedActions({ actorRole: 'SYSTEM_ADMIN', targetRole: 'USER', isSelf: false, targetLifecycle: 'ANONYMIZED' });
    assert.equal(a.edit, false);
    assert.equal(a.archive, false);
    assert.ok(a.lockedReason);
  });
});
