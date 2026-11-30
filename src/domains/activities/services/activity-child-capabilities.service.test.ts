import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveChildHierarchyFlags } from './activity-child-capabilities.service.js';

describe('deriveChildHierarchyFlags (NG-779-P7.1)', () => {
  it('Portfolio Initiative-class (level > min): Add + Link via same-WS', () => {
    const flags = deriveChildHierarchyFlags({
      parentLevel: 1,
      minLevel: 0,
      maxLevel: 1,
      workspaceType: 'PORTFOLIO',
      hasChildWorkspaces: true,
    });
    assert.equal(flags.canAddChild, true);
    assert.equal(flags.canLinkChild, true);
    assert.equal(flags.sameWorkspaceChildTypesExist, true);
    assert.equal(flags.crossWorkspaceBridgeEligible, false);
  });

  it('Portfolio Epic-class (leaf / minLevel): Link via bridge only', () => {
    const flags = deriveChildHierarchyFlags({
      parentLevel: 0,
      minLevel: 0,
      maxLevel: 1,
      workspaceType: 'PORTFOLIO',
      hasChildWorkspaces: true,
    });
    assert.equal(flags.canAddChild, false);
    assert.equal(flags.canLinkChild, true);
    assert.equal(flags.crossWorkspaceBridgeEligible, true);
  });

  it('Portfolio leaf with no child workspaces: neither', () => {
    const flags = deriveChildHierarchyFlags({
      parentLevel: 0,
      minLevel: 0,
      maxLevel: 1,
      workspaceType: 'PORTFOLIO',
      hasChildWorkspaces: false,
    });
    assert.equal(flags.canAddChild, false);
    assert.equal(flags.canLinkChild, false);
  });

  it('Marketing / Development level > 0: Add + Link (same-WS)', () => {
    for (const workspaceType of ['MARKETING', 'DEVELOPMENT', 'OPS', 'CUSTOM']) {
      const flags = deriveChildHierarchyFlags({
        parentLevel: 1,
        minLevel: 0,
        maxLevel: 1,
        workspaceType,
        hasChildWorkspaces: false,
      });
      assert.equal(flags.canAddChild, true, workspaceType);
      assert.equal(flags.canLinkChild, true, workspaceType);
      assert.equal(flags.crossWorkspaceBridgeEligible, false, workspaceType);
    }
  });

  it('Marketing / Development level 0: neither', () => {
    for (const workspaceType of ['MARKETING', 'DEVELOPMENT']) {
      const flags = deriveChildHierarchyFlags({
        parentLevel: 0,
        minLevel: 0,
        maxLevel: 1,
        workspaceType,
        hasChildWorkspaces: false,
      });
      assert.equal(flags.canAddChild, false, workspaceType);
      assert.equal(flags.canLinkChild, false, workspaceType);
    }
  });

  it('both buttons simultaneous when same-WS child types exist', () => {
    const flags = deriveChildHierarchyFlags({
      parentLevel: 2,
      minLevel: 0,
      maxLevel: 2,
      workspaceType: 'CUSTOM',
      hasChildWorkspaces: false,
    });
    assert.equal(flags.canAddChild && flags.canLinkChild, true);
  });

  it('null parent level: neither', () => {
    const flags = deriveChildHierarchyFlags({
      parentLevel: null,
      minLevel: 0,
      maxLevel: 1,
      workspaceType: 'PORTFOLIO',
      hasChildWorkspaces: true,
    });
    assert.equal(flags.canAddChild, false);
    assert.equal(flags.canLinkChild, false);
  });
});
