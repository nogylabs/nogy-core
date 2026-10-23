import { escapeHtml } from './templates/html-escape.js';
import { EMAIL_TEXT } from './templates/partials/email-styles.js';

const PARAGRAPH = `margin:0 0 16px 0;font-size:16px;line-height:24px;color:${EMAIL_TEXT};`;

/** Bold, italic, and http(s) links. Every other character is escaped. */
function renderInline(source: string): string {
  const pattern = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_/g;
  let html = '';
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    html += escapeHtml(source.slice(last, index));
    if (match[1] !== undefined && match[2] !== undefined) {
      html += `<a href="${escapeHtml(match[2])}" style="color:#175CD3;text-decoration:underline;">${escapeHtml(match[1])}</a>`;
    } else if (match[3] !== undefined) {
      html += `<strong>${escapeHtml(match[3])}</strong>`;
    } else if (match[4] !== undefined) {
      html += `<strong>${escapeHtml(match[4])}</strong>`;
    } else if (match[5] !== undefined) {
      html += `<em>${escapeHtml(match[5])}</em>`;
    } else if (match[6] !== undefined) {
      html += `<em>${escapeHtml(match[6])}</em>`;
    }
    last = index + match[0].length;
  }
  html += escapeHtml(source.slice(last));
  return html.replace(/\n/g, '<br>');
}

export function confirmationMarkdownToEmailHtml(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="${PARAGRAPH}">${renderInline(block)}</p>`)
    .join('');
}

export function confirmationPlainText(source: string): string {
  return source
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
