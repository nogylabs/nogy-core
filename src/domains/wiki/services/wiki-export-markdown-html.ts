import { marked } from 'marked';
import { sanitizeWikiExportHtml } from './wiki-export-sanitize.js';
import { markdownToBlocks } from '../blocks/wiki-block-parse.js';
import type { WikiBlock } from '../blocks/wiki-block-types.js';
import { escapeHtml } from '../utils/wiki-export-filename.js';
import { normalizeCalloutMarkdown } from './wiki-export-callout-normalize.js';
import type { WikiPdfExportContext } from './wiki-export-context.types.js';
import {
  renderMacroBlockToHtml,
  WIKI_PDF_MACRO_PRINT_CSS,
} from './wiki-export-macro-html.js';

const WIKI_ATTACHMENT_SRC_RE =
  /\/api\/wiki\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;

export type WikiPdfImageResolver = (attachmentId: string) => Promise<string | null>;

marked.setOptions({
  gfm: true,
  breaks: true,
});

function renderTextMarkdown(markdown: string): string {
  if (!markdown.trim()) return '';
  return marked.parse(markdown, { async: false }) as string;
}

function renderCodeBlock(block: Extract<WikiBlock, { type: 'code' }>): string {
  const lang = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : '';
  return `<pre><code${lang}>${escapeHtml(block.source)}</code></pre>`;
}

function renderDiagramBlock(): string {
  return '<div class="wiki-pdf-macro">[Diagram]</div>';
}

async function renderImageBlock(
  block: Extract<WikiBlock, { type: 'image' }>,
  resolveImage: WikiPdfImageResolver,
): Promise<string> {
  const match = WIKI_ATTACHMENT_SRC_RE.exec(block.src);
  const attachmentId = match?.[1];
  let src = block.src;
  if (attachmentId) {
    const dataUri = await resolveImage(attachmentId);
    if (dataUri) src = dataUri;
  }
  const alt = escapeHtml(block.alt ?? '');
  const width = block.width ? ` width="${block.width}"` : '';
  const alignClass = block.align ? ` class="wiki-pdf-image-align-${block.align}"` : '';
  return `<figure${alignClass}><img src="${escapeHtml(src)}" alt="${alt}"${width} /></figure>`;
}

async function renderBlock(
  block: WikiBlock,
  resolveImage: WikiPdfImageResolver,
  exportContext: WikiPdfExportContext,
): Promise<string> {
  switch (block.type) {
    case 'text':
      return renderTextMarkdown(block.markdown);
    case 'separator':
      return '<hr />';
    case 'code':
      return renderCodeBlock(block);
    case 'diagram':
      return renderDiagramBlock();
    case 'macro':
      return renderMacroBlockToHtml(block, exportContext);
    case 'image':
      return renderImageBlock(block, resolveImage);
    case 'unknown':
      return `<pre class="wiki-pdf-unknown">${escapeHtml(block.raw)}</pre>`;
    default: {
      const _exhaustive: never = block;
      return _exhaustive;
    }
  }
}

export async function renderWikiMarkdownToPdfBodyHtml(
  markdown: string,
  resolveImage: WikiPdfImageResolver,
  exportContext: WikiPdfExportContext,
): Promise<string> {
  const normalized = normalizeCalloutMarkdown(markdown);
  const blocks = markdownToBlocks(normalized);
  const parts: string[] = [];
  for (const block of blocks) {
    parts.push(await renderBlock(block, resolveImage, exportContext));
  }
  // NGDEV-470: never hand raw page HTML to the server-side PDF browser.
  return sanitizeWikiExportHtml(parts.join('\n'));
}

const PDF_PRINT_CSS = `
  body {
    font-family: Arial, Helvetica, sans-serif;
    font-size: 12px;
    line-height: 1.5;
    color: #172B4D;
  }
  h1, h2, h3, h4, h5, h6 {
    color: #172B4D;
    margin-top: 1.2em;
    margin-bottom: 0.5em;
  }
  h1 { font-size: 22px; }
  .metadata {
    color: #667085;
    font-size: 11px;
    margin: 0 0 20px;
    padding-bottom: 12px;
    border-bottom: 1px solid #DFE1E6;
  }
  .metadata div { margin: 2px 0; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 12px 0;
  }
  th, td {
    border: 1px solid #DFE1E6;
    padding: 6px 8px;
    text-align: left;
  }
  th { background: #F4F5F7; }
  code {
    background: #F4F5F7;
    padding: 2px 4px;
    border-radius: 3px;
    font-size: 11px;
  }
  pre {
    background: #F4F5F7;
    padding: 12px;
    overflow-wrap: break-word;
    white-space: pre-wrap;
    border-radius: 4px;
  }
  pre code { background: transparent; padding: 0; }
  blockquote {
    border-left: 3px solid #DFE1E6;
    margin: 12px 0;
    padding: 4px 12px;
    color: #344054;
  }
  ul, ol { padding-left: 24px; }
  .wiki-pdf-macro {
    background: #F4F5F7;
    border: 1px dashed #DFE1E6;
    border-radius: 4px;
    color: #667085;
    font-size: 11px;
    margin: 12px 0;
    padding: 10px 12px;
  }
  .wiki-pdf-image-align-center { text-align: center; }
  .wiki-pdf-image-align-right { text-align: right; }
  img { max-width: 100%; height: auto; }
  ${WIKI_PDF_MACRO_PRINT_CSS}
`;

export function buildWikiPdfHtml(params: {
  title: string;
  createdByName: string;
  updatedAt: string;
  workspaceName: string;
  bodyHtml: string;
}): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>${PDF_PRINT_CSS}</style>
  </head>
  <body>
    <h1>${escapeHtml(params.title)}</h1>
    <div class="metadata">
      <div>Created by ${escapeHtml(params.createdByName)}</div>
      <div>Last updated ${escapeHtml(params.updatedAt)}</div>
      <div>Workspace ${escapeHtml(params.workspaceName)}</div>
    </div>
    ${params.bodyHtml}
  </body>
</html>`;
}
