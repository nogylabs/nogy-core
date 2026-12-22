import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allocateRouteCode,
  displaySlug,
  parseTrailingRouteCode,
  routeCodeCandidates,
} from './route-code.js';

describe('route code', () => {
  const id = '6db6c92b-d1f4-42d8-b378-26ab7c330375';

  it('uses the shortest free suffix and lengthens only the new id', async () => {
    const taken = new Set(['26ab7c330375']);
    const code = await allocateRouteCode(id, async (candidate) => taken.has(candidate));
    assert.equal(code, 'b37826ab7c330375');
    assert.deepEqual(routeCodeCandidates(id)[0], '26ab7c330375');
  });

  it('parses the segment after the last hyphen and ignores a 12-digit prefix of a longer code', () => {
    assert.equal(parseTrailingRouteCode('delivery-26ab7c330375'), '26ab7c330375');
    assert.equal(parseTrailingRouteCode('NGDEV-578-26ab7c330375'), '26ab7c330375');
    assert.equal(parseTrailingRouteCode('release-planning-b37826ab7c330375'), 'b37826ab7c330375');
    assert.equal(parseTrailingRouteCode('26ab7c330375'), null);
    assert.equal(parseTrailingRouteCode('delivery-26ab7c33037'), null);
    assert.equal(parseTrailingRouteCode('ONBOARDING'), null);
    assert.equal(parseTrailingRouteCode('ONBOARDING-8'), null);
  });

  it('falls back when the display name normalizes to nothing', () => {
    assert.equal(displaySlug('Release Planning', 'board'), 'release-planning');
    assert.equal(displaySlug('!!!', 'board'), 'board');
    assert.equal(displaySlug('!!!', 'page'), 'page');
    assert.equal(displaySlug('!!!', 'whiteboard'), 'whiteboard');
  });
});
