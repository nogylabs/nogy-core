import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeHtml, sanitizePdfFileName } from './wiki-export-filename.js';

describe('sanitizePdfFileName', () => {
  it('lowercases and hyphenates titles', () => {
    assert.equal(sanitizePdfFileName('My Wiki Page!'), 'my-wiki-page');
  });

  it('falls back when title is empty after sanitization', () => {
    assert.equal(sanitizePdfFileName('***'), 'wiki-page');
  });
});

describe('escapeHtml', () => {
  it('escapes unsafe characters', () => {
    assert.equal(escapeHtml('<script>"x"&</script>'), '&lt;script&gt;&quot;x&quot;&amp;&lt;/script&gt;');
  });
});
