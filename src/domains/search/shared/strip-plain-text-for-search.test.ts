import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWikiExcerpt } from '../services/search-document.service.js';
import { stripPlainTextForSearch } from './strip-plain-text-for-search.js';

describe('stripPlainTextForSearch (NG-607 mermaid fences)', () => {
  it('strips mermaid code fence body from excerpt text', () => {
    const md = `# Architecture

\`\`\`mermaid
graph TD
  Payment --> Done
\`\`\`

More prose after.`;

    const plain = stripPlainTextForSearch(md);
    assert.match(plain, /Architecture/);
    assert.doesNotMatch(plain, /graph TD/);
    assert.doesNotMatch(plain, /Payment -->/);
    assert.match(plain, /More prose after/);
  });
});

describe('buildWikiExcerpt', () => {
  it('does not lead with mermaid fence when diagram is at top', () => {
    const md = `# Architecture

\`\`\`mermaid
graph TD
  A --> B
\`\`\``;

    const excerpt = buildWikiExcerpt(md);
    assert.match(excerpt, /Architecture/);
    assert.doesNotMatch(excerpt, /graph TD/);
  });
});
