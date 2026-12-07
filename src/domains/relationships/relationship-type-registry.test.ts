import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isAllowedRelationshipTuple,
  relationshipTypesForTarget,
} from './relationship-type-registry.js';

describe('relationship-type-registry (NG-788-P4)', () => {
  it('allows ACTIVITY → ACTIVITY REFERENCE', () => {
    assert.equal(isAllowedRelationshipTuple('ACTIVITY', 'ACTIVITY', 'REFERENCE'), true);
  });

  it('still allows ACTIVITY → WIKI_PAGE REFERENCE', () => {
    assert.equal(isAllowedRelationshipTuple('ACTIVITY', 'WIKI_PAGE', 'REFERENCE'), true);
  });

  it('exposes REFERENCE in activity target picker types', () => {
    assert.ok(relationshipTypesForTarget('ACTIVITY').includes('REFERENCE'));
  });

  it('does not invent WIKI → ACTIVITY persistence tuple', () => {
    assert.equal(isAllowedRelationshipTuple('WIKI_PAGE' as any, 'ACTIVITY', 'REFERENCE'), false);
  });
});
