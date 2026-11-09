import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPrefixTsQueryInput } from './build-prefix-tsquery.js';

describe('buildPrefixTsQueryInput', () => {
  it('prefixes a single token', () => {
    assert.equal(buildPrefixTsQueryInput('Tan'), 'tan:*');
  });

  it('ands completed tokens and prefixes the last', () => {
    assert.equal(buildPrefixTsQueryInput('Frank La'), 'frank & la:*');
  });

  it('splits punctuation like NG-605', () => {
    assert.equal(buildPrefixTsQueryInput('NG-605'), 'ng & 605:*');
  });

  it('returns null for empty / non-alnum', () => {
    assert.equal(buildPrefixTsQueryInput('   '), null);
    assert.equal(buildPrefixTsQueryInput('***'), null);
  });
});
