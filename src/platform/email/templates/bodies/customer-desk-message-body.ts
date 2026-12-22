import type { EmailBranding } from '../../branding/branding.types.js';
import type { CustomerDeskMessageContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function customerDeskMessageBodyFragment(ctx: CustomerDeskMessageContext, _branding: EmailBranding): string {
  const paragraphs = ctx.message
    .split(/\n{2,}/)
    .map((block) => `<p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">${escapeHtml(ctx.subject)}</h1>
                  ${paragraphs}
                  <p style="margin: 16px 0 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    Sent from ${escapeHtml(ctx.deskName)}.
                  </p>
                </td>
              </tr>`;
}

export function customerDeskMessageBodyText(ctx: CustomerDeskMessageContext): string {
  return `${ctx.subject}\n\n${ctx.message}\n\nSent from ${ctx.deskName}.`;
}
