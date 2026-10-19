import type { WikiBlock } from '../blocks/wiki-block-types.js';
import { escapeHtml } from '../utils/wiki-export-filename.js';
import { normalizeCalloutType } from './wiki-export-callout-normalize.js';
import type { WikiPdfChildPage, WikiPdfExportContext } from './wiki-export-context.types.js';
import { extractHeadingsFromMarkdown } from './wiki-export-toc.js';

const CALLOUT_LABELS: Record<string, string> = {
  info: 'INFO',
  warning: 'WARNING',
  decision: 'DECISION',
  success: 'SUCCESS',
  tip: 'TIP',
};

function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(iso).toLocaleDateString('en-GB');
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function macroCardShell(title: string, count: number | null, bodyHtml: string): string {
  const countHtml =
    count === null ? '' : ` <span class="wiki-pdf-macro-count">(${count})</span>`;
  return `<div class="wiki-pdf-macro-card">
  <div class="wiki-pdf-macro-card-header">${escapeHtml(title)}${countHtml}</div>
  <div class="wiki-pdf-macro-card-body">${bodyHtml}</div>
</div>`;
}

function renderTocMacro(ctx: WikiPdfExportContext): string {
  const headings = extractHeadingsFromMarkdown(ctx.markdown);
  const items =
    headings.length === 0
      ? '<p class="wiki-pdf-macro-empty">No headings found.</p>'
      : `<ul class="wiki-pdf-toc-list">${headings
          .map(
            (h) =>
              `<li class="wiki-pdf-toc-level-${h.level}">${escapeHtml(h.text)}</li>`,
          )
          .join('')}</ul>`;
  return `<div class="wiki-pdf-macro-toc">
  <div class="wiki-pdf-macro-toc-header">Contents</div>
  ${items}
</div>`;
}

function renderCalloutMacro(block: Extract<WikiBlock, { type: 'macro' }>): string {
  const type = normalizeCalloutType(block.attributes.type);
  const label = CALLOUT_LABELS[type] ?? 'INFO';
  const body = escapeHtml(block.body ?? '').replace(/\n/g, '<br />');
  return `<div class="wiki-pdf-callout wiki-pdf-callout-${type}">
  <div class="wiki-pdf-callout-label">${label}</div>
  <div class="wiki-pdf-callout-text">${body}</div>
</div>`;
}

function renderChildPageCards(children: WikiPdfChildPage[]): string {
  return `<div class="wiki-pdf-child-cards">${children
    .map(
      (p) =>
        `<div class="wiki-pdf-child-card">
  <div class="wiki-pdf-child-title">${escapeHtml(p.title)}</div>
  <div class="wiki-pdf-child-meta">${escapeHtml(formatRelativeDate(p.updatedAt))}</div>
</div>`,
    )
    .join('')}</div>`;
}

function renderChildPageList(children: WikiPdfChildPage[]): string {
  return `<ul class="wiki-pdf-child-list">${children
    .map(
      (p) =>
        `<li class="wiki-pdf-child-list-row">
  <span class="wiki-pdf-child-title">${escapeHtml(p.title)}</span>
  <span class="wiki-pdf-child-meta">${escapeHtml(formatRelativeDate(p.updatedAt))}</span>
</li>`,
    )
    .join('')}</ul>`;
}

function renderChildPageGallery(children: WikiPdfChildPage[]): string {
  return `<div class="wiki-pdf-child-gallery">${children
    .map(
      (p) =>
        `<div class="wiki-pdf-child-gallery-card">
  <div class="wiki-pdf-child-gallery-thumb"></div>
  <div class="wiki-pdf-child-title">${escapeHtml(p.title)}</div>
  <div class="wiki-pdf-child-meta">${escapeHtml(formatRelativeDate(p.updatedAt))}</div>
</div>`,
    )
    .join('')}</div>`;
}

function renderChildPagesMacro(
  block: Extract<WikiBlock, { type: 'macro' }>,
  ctx: WikiPdfExportContext,
): string {
  const children = ctx.childPages;
  if (children.length === 0) return '';

  const view = (block.attributes.view as string) || 'cards';
  let body = '';
  if (view === 'list') body = renderChildPageList(children);
  else if (view === 'gallery') body = renderChildPageGallery(children);
  else body = renderChildPageCards(children);

  return macroCardShell('Child pages', children.length, body);
}

function renderAttachmentsListMacro(ctx: WikiPdfExportContext): string {
  const attachments = ctx.attachments;
  if (attachments.length === 0) return '';

  const rows = attachments
    .map(
      (a) =>
        `<tr>
  <td>${escapeHtml(a.fileName)}</td>
  <td>${escapeHtml(formatFileSize(a.sizeBytes))}</td>
</tr>`,
    )
    .join('');

  const table = `<table class="wiki-pdf-attachments-table">
  <thead><tr><th>File</th><th>Size</th></tr></thead>
  <tbody>${rows}</tbody>
</table>`;

  return macroCardShell('Attachments', attachments.length, table);
}

function renderActivityListMacro(ctx: WikiPdfExportContext): string {
  const rows = ctx.activityLinks;
  if (rows.length === 0) return '';

  const tableRows = rows
    .map(
      (r) =>
        `<tr>
  <td>${escapeHtml(r.key ?? r.id)}</td>
  <td>${escapeHtml(r.title)}</td>
  <td>${escapeHtml(r.inverseLabel)}</td>
  <td>${escapeHtml(r.workspaceName)}</td>
</tr>`,
    )
    .join('');

  const table = `<table class="wiki-pdf-activity-table">
  <thead><tr><th>Key</th><th>Summary</th><th>Relation</th><th>Workspace</th></tr></thead>
  <tbody>${tableRows}</tbody>
</table>`;

  return macroCardShell('Related Activities', rows.length, table);
}

function renderUnknownMacro(block: Extract<WikiBlock, { type: 'macro' }>): string {
  const label = escapeHtml(block.macroType);
  return `<div class="wiki-pdf-macro">[Macro: ${label}]</div>`;
}

export function renderMacroBlockToHtml(
  block: Extract<WikiBlock, { type: 'macro' }>,
  ctx: WikiPdfExportContext,
): string {
  switch (block.macroType) {
    case 'toc':
      return renderTocMacro(ctx);
    case 'callout':
      return renderCalloutMacro(block);
    case 'child-pages':
      return renderChildPagesMacro(block, ctx);
    case 'attachments-list':
      return renderAttachmentsListMacro(ctx);
    case 'activity-list':
      return renderActivityListMacro(ctx);
    default:
      return renderUnknownMacro(block);
  }
}

export const WIKI_PDF_MACRO_PRINT_CSS = `
  .wiki-pdf-macro-toc {
    border: 1px solid #DFE1E6;
    border-radius: 6px;
    margin: 12px 0;
    padding: 12px 14px;
    background: #FAFBFC;
  }
  .wiki-pdf-macro-toc-header {
    font-size: 13px;
    font-weight: 600;
    color: #344054;
    margin-bottom: 8px;
  }
  .wiki-pdf-toc-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .wiki-pdf-toc-list li {
    margin: 4px 0;
    color: #344054;
    font-size: 12px;
  }
  .wiki-pdf-toc-level-1 { font-weight: 600; }
  .wiki-pdf-toc-level-2 { padding-left: 12px; }
  .wiki-pdf-toc-level-3 { padding-left: 24px; color: #667085; }
  .wiki-pdf-macro-empty { color: #667085; font-size: 12px; margin: 0; }
  .wiki-pdf-callout {
    border: 1px solid #DFE1E6;
    border-radius: 6px;
    margin: 12px 0;
    padding: 12px 14px;
  }
  .wiki-pdf-callout-label {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    margin-bottom: 6px;
  }
  .wiki-pdf-callout-text { font-size: 12px; line-height: 1.5; margin: 0; }
  .wiki-pdf-callout-info { background: #eff6ff; border-color: #bfdbfe; }
  .wiki-pdf-callout-info .wiki-pdf-callout-label { color: #1d4ed8; }
  .wiki-pdf-callout-info .wiki-pdf-callout-text { color: #1e3a8a; }
  .wiki-pdf-callout-warning { background: #fffbeb; border-color: #fde68a; }
  .wiki-pdf-callout-warning .wiki-pdf-callout-label { color: #b45309; }
  .wiki-pdf-callout-warning .wiki-pdf-callout-text { color: #78350f; }
  .wiki-pdf-callout-decision { background: #faf5ff; border-color: #e9d5ff; }
  .wiki-pdf-callout-decision .wiki-pdf-callout-label { color: #7e22ce; }
  .wiki-pdf-callout-decision .wiki-pdf-callout-text { color: #581c87; }
  .wiki-pdf-callout-success { background: #f0fdf4; border-color: #bbf7d0; }
  .wiki-pdf-callout-success .wiki-pdf-callout-label { color: #15803d; }
  .wiki-pdf-callout-success .wiki-pdf-callout-text { color: #14532d; }
  .wiki-pdf-callout-tip { background: #f0fdfa; border-color: #99f6e4; }
  .wiki-pdf-callout-tip .wiki-pdf-callout-label { color: #0f766e; }
  .wiki-pdf-callout-tip .wiki-pdf-callout-text { color: #134e4a; }
  .wiki-pdf-macro-card {
    border: 1px solid #DFE1E6;
    border-radius: 6px;
    margin: 12px 0;
    overflow: hidden;
  }
  .wiki-pdf-macro-card-header {
    background: #F4F5F7;
    border-bottom: 1px solid #DFE1E6;
    font-size: 12px;
    font-weight: 600;
    padding: 8px 12px;
    color: #344054;
  }
  .wiki-pdf-macro-count { color: #667085; font-weight: 500; }
  .wiki-pdf-macro-card-body { padding: 10px 12px; }
  .wiki-pdf-child-cards { display: grid; gap: 8px; }
  .wiki-pdf-child-card {
    border: 1px solid #EAECF0;
    border-radius: 4px;
    padding: 8px 10px;
    background: #fff;
  }
  .wiki-pdf-child-title { font-size: 12px; font-weight: 600; color: #172B4D; }
  .wiki-pdf-child-meta { font-size: 11px; color: #667085; margin-top: 2px; }
  .wiki-pdf-child-list { list-style: none; margin: 0; padding: 0; }
  .wiki-pdf-child-list-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
    border-bottom: 1px solid #F2F4F7;
    font-size: 12px;
  }
  .wiki-pdf-child-gallery {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .wiki-pdf-child-gallery-card {
    border: 1px solid #EAECF0;
    border-radius: 4px;
    padding: 8px;
  }
  .wiki-pdf-child-gallery-thumb {
    height: 48px;
    background: #F2F4F7;
    border-radius: 3px;
    margin-bottom: 6px;
  }
  .wiki-pdf-attachments-table,
  .wiki-pdf-activity-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
  }
  .wiki-pdf-attachments-table th,
  .wiki-pdf-attachments-table td,
  .wiki-pdf-activity-table th,
  .wiki-pdf-activity-table td {
    border: 1px solid #EAECF0;
    padding: 6px 8px;
    text-align: left;
  }
  .wiki-pdf-attachments-table th,
  .wiki-pdf-activity-table th {
    background: #F9FAFB;
    font-weight: 600;
    color: #475467;
  }
`;
