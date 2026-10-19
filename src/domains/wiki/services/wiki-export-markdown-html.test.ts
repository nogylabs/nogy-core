import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markdownToBlocks } from '../blocks/wiki-block-parse.js';
import { buildWikiPdfHtml, renderWikiMarkdownToPdfBodyHtml } from './wiki-export-markdown-html.js';
import type { WikiPdfExportContext } from './wiki-export-context.types.js';
import { renderMacroBlockToHtml } from './wiki-export-macro-html.js';

function testExportContext(overrides: Partial<WikiPdfExportContext> = {}): WikiPdfExportContext {
  return {
    page: {
      id: 'page-1',
      wikiSpaceId: 'space-1',
      workspaceId: 'ws-1',
      parentPageId: null,
      title: 'Test',
      slug: 'test',
      contentMarkdown: '',
      versionNumber: 1,
      sortOrder: 0,
      createdAt: '2026-06-15T00:00:00.000Z',
      updatedAt: '2026-06-15T00:00:00.000Z',
      createdBy: { id: 'u1', email: 'a@b.c', fullName: 'Ada' },
      updatedBy: { id: 'u1', email: 'a@b.c', fullName: 'Ada' },
    },
    workspace: { id: 'ws-1', name: 'Delivery' },
    markdown: overrides.markdown ?? '',
    childPages: overrides.childPages ?? [],
    attachments: overrides.attachments ?? [],
    activityLinks: overrides.activityLinks ?? [],
    ...overrides,
  };
}

describe('markdownToBlocks parity fixtures', () => {
  it('parses separator block', () => {
    const blocks = markdownToBlocks('Before\n\n---\n\nAfter');
    assert.equal(blocks.length, 3);
    assert.equal(blocks[1]?.type, 'separator');
  });

  it('parses asterisk separator block', () => {
    const blocks = markdownToBlocks('Before\n\n***\n\nAfter');
    assert.equal(blocks.length, 3);
    assert.equal(blocks[1]?.type, 'separator');
  });

  it('parses underscore separator block', () => {
    const blocks = markdownToBlocks('Before\n\n___\n\nAfter');
    assert.equal(blocks.length, 3);
    assert.equal(blocks[1]?.type, 'separator');
  });

  it('parses code fence', () => {
    const blocks = markdownToBlocks('```ts\nconst x = 1;\n```');
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.type, 'code');
  });
});

describe('renderWikiMarkdownToPdfBodyHtml', () => {
  it('renders headings, lists, tables, and code', async () => {
    const markdown = [
      '# Title',
      '',
      '- one',
      '- two',
      '',
      '| A | B |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '```js',
      'console.log(1)',
      '```',
    ].join('\n');

    const html = await renderWikiMarkdownToPdfBodyHtml(
      markdown,
      async () => null,
      testExportContext({ markdown }),
    );
    assert.match(html, /<h1>/);
    assert.match(html, /<ul>/);
    assert.match(html, /<table>/);
    assert.match(html, /<pre><code/);
  });

  it('renders toc macro as heading list', async () => {
    const markdown = '# Alpha\n\n{{toc}}\n\n## Beta\n';
    const html = await renderWikiMarkdownToPdfBodyHtml(
      markdown,
      async () => null,
      testExportContext({ markdown }),
    );
    assert.doesNotMatch(html, /\[Macro: toc\]/);
    assert.match(html, /Contents/);
    assert.match(html, /Alpha/);
    assert.match(html, /Beta/);
  });

  it('renders callout macro with styled block', async () => {
    const markdown = '{{callout type="warning"}}Watch out{{/callout}}';
    const html = await renderWikiMarkdownToPdfBodyHtml(
      markdown,
      async () => null,
      testExportContext({ markdown }),
    );
    assert.doesNotMatch(html, /\[Macro: callout\]/);
    assert.match(html, /wiki-pdf-callout-warning/);
    assert.match(html, /WARNING/);
    assert.match(html, /Watch out/);
  });
});

describe('buildWikiPdfHtml', () => {
  it('includes metadata block', () => {
    const html = buildWikiPdfHtml({
      title: 'Test Page',
      createdByName: 'Ada Lovelace',
      updatedAt: '2026-06-15',
      workspaceName: 'Delivery',
      bodyHtml: '<p>Body</p>',
    });
    assert.match(html, /<h1>Test Page<\/h1>/);
    assert.match(html, /Created by Ada Lovelace/);
    assert.match(html, /Workspace Delivery/);
    assert.match(html, /<p>Body<\/p>/);
  });
});

describe('renderMacroBlockToHtml', () => {
  it('renders child-pages cards', () => {
    const block = markdownToBlocks('{{child-pages}}')[0];
    assert.equal(block?.type, 'macro');
    if (block?.type !== 'macro') return;

    const html = renderMacroBlockToHtml(block, testExportContext({
      childPages: [
        { id: 'c1', title: 'Child One', updatedAt: '2026-06-14T00:00:00.000Z' },
      ],
    }));
    assert.match(html, /Child pages/);
    assert.match(html, /Child One/);
  });

  it('omits empty child-pages macro', () => {
    const block = markdownToBlocks('{{child-pages}}')[0];
    assert.equal(block?.type, 'macro');
    if (block?.type !== 'macro') return;
    assert.equal(renderMacroBlockToHtml(block, testExportContext()), '');
  });

  it('renders attachments table', () => {
    const block = markdownToBlocks('{{attachments-list}}')[0];
    assert.equal(block?.type, 'macro');
    if (block?.type !== 'macro') return;

    const html = renderMacroBlockToHtml(block, testExportContext({
      attachments: [
        {
          attachmentId: 'a1',
          fileName: 'spec.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
          createdAt: '2026-06-15T00:00:00.000Z',
          hasPreview: false,
          isImage: false,
          uploadedBy: { id: 'u1', name: 'Ada' },
        },
      ],
    }));
    assert.match(html, /Attachments/);
    assert.match(html, /spec\.pdf/);
    assert.match(html, /2 KB/);
  });

  it('renders activity backlinks table', () => {
    const block = markdownToBlocks('{{activity-list}}')[0];
    assert.equal(block?.type, 'macro');
    if (block?.type !== 'macro') return;

    const html = renderMacroBlockToHtml(block, testExportContext({
      activityLinks: [
        {
          id: 'act-1',
          type: 'ACTIVITY',
          key: 'DEL-1',
          title: 'Ship PDF macros',
          workspaceId: 'ws-1',
          workspaceName: 'Delivery',
          relationType: 'REFERENCE',
          inverseLabel: 'Referenced by',
          relationshipId: 'rel-1',
          linkedAt: '2026-06-15T00:00:00.000Z',
        },
      ],
    }));
    assert.match(html, /Related Activities/);
    assert.match(html, /DEL-1/);
    assert.match(html, /Ship PDF macros/);
    assert.match(html, /Referenced by/);
  });

  it('keeps placeholder for unknown macros', () => {
    const block = markdownToBlocks('{{future-macro}}')[0];
    assert.equal(block?.type, 'macro');
    if (block?.type !== 'macro') return;
    assert.match(renderMacroBlockToHtml(block, testExportContext()), /\[Macro: future-macro\]/);
  });
});
