import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sanitizeWikiExportHtml } from './wiki-export-sanitize.js';

describe('sanitizeWikiExportHtml (NGDEV-470)', () => {
  it('removes elements that load resources or run code', () => {
    const out = sanitizeWikiExportHtml(
      [
        '<iframe src="http://169.254.169.254/latest/meta-data/"></iframe>',
        '<script>fetch("http://internal")</script>',
        '<img src="http://internal-host:8080/x">',
        '<object data="http://x"></object><embed src="http://x">',
        '<link rel="stylesheet" href="http://x/a.css"><style>body{background:url(http://x)}</style>',
        '<a href="javascript:alert(1)">bad</a>',
        '<p onclick="alert(1)">text</p>',
      ].join(''),
    );
    for (const needle of ['<iframe', '<script', 'fetch(', 'internal-host', '<object', '<embed', '<link', '<style', 'javascript:', 'onclick']) {
      assert.equal(out.includes(needle), false, `${needle} survived: ${out}`);
    }
    assert.ok(out.includes('<p>text</p>'));
  });

  it('keeps exporter markup: data images, figures, mentions, tables, links', () => {
    const html =
      '<figure class="wiki-pdf-image-align-center"><img src="data:image/png;base64,AAAA" alt="a" width="200" /></figure>' +
      '<span class="wiki-mention" data-activity-id="x">NGDEV-1</span>' +
      '<div class="wiki-pdf-macro-card"><table><tr><th>A</th></tr><tr><td>1</td></tr></table></div>' +
      '<a href="https://example.com">site</a><pre><code class="language-ts">x</code></pre>';
    const out = sanitizeWikiExportHtml(html);
    assert.ok(out.includes('src="data:image/png;base64,AAAA"'), out);
    assert.ok(out.includes('class="wiki-pdf-image-align-center"'), out);
    assert.ok(out.includes('data-activity-id="x"'), out);
    assert.ok(out.includes('<table>') && out.includes('<td>1</td>'), out);
    assert.ok(out.includes('href="https://example.com"'), out);
    assert.ok(out.includes('class="language-ts"'), out);
  });
});
