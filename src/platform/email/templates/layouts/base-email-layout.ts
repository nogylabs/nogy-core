import { EMAIL_CARD_MAX_WIDTH, EMAIL_FONT_STACK, EMAIL_PAGE_BG } from '../partials/email-styles.js';

export type BaseEmailLayoutParams = {
  documentTitle: string;
  preheader?: string;
  /** Concatenated &lt;tr&gt;…&lt;/tr&gt; rows inside the inner card (header, body, footer). */
  cardRowsHtml: string;
};

/**
 * Single outer shell: table-first, ~600px card, web-safe font stack (NG-200).
 */
export function baseEmailLayout(params: BaseEmailLayoutParams): string {
  const { documentTitle, preheader, cardRowsHtml } = params;
  const pre = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#ffffff;opacity:0;">${preheader}</div>`
    : '';
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${documentTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: ${EMAIL_PAGE_BG}; font-family: ${EMAIL_FONT_STACK};">
  ${pre}
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color: ${EMAIL_PAGE_BG}; padding: 40px 0;">
    <tr>
      <td align="center">
        <table width="${EMAIL_CARD_MAX_WIDTH}" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);">
          ${cardRowsHtml}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
