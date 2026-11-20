import sanitizeHtml from 'sanitize-html';

/**
 * NGDEV-470 / NGB-111 — allow-list for wiki PDF export HTML.
 *
 * Mirrors the UI rich-document sanitizer (rehype-sanitize default schema + img/br/figure/div/span with
 * class and data-* attributes). Anything that can load a resource or run code (script, iframe, object,
 * embed, link, meta, style, form, on* handlers, javascript: URLs, remote images) is removed, so the
 * server-side PDF browser never receives instructions from page content.
 */
const ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote', 'pre', 'code', 'kbd', 'samp',
  'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small', 'span', 'div',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'input', 'details', 'summary',
];

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    '*': ['class', 'data-*', 'align'],
    a: ['href', 'title', 'class', 'data-*'],
    img: ['src', 'alt', 'width', 'height', 'class', 'data-*'],
    th: ['colspan', 'rowspan', 'align', 'class'],
    td: ['colspan', 'rowspan', 'align', 'class'],
    ol: ['start', 'class'],
    // GFM task-list checkboxes
    input: ['type', 'checked', 'disabled'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    // Only inline data images: attachment images are already resolved to data: URIs; remote images
    // would make the server fetch an attacker-chosen URL (Q461.4 = A).
    img: ['data'],
  },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'template'],
  exclusiveFilter: (frame) => frame.tag === 'input' && frame.attribs.type !== 'checkbox',
};

export function sanitizeWikiExportHtml(html: string): string {
  return sanitizeHtml(html, SANITIZE_OPTIONS);
}
