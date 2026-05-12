import type { EmailBranding } from '../../branding/branding.types.js';
import { escapeHtml } from '../html-escape.js';
import { EMAIL_FONT_STACK, EMAIL_MUTED } from './email-styles.js';

export function emailFooterPartial(branding: EmailBranding): string {
  const year = new Date().getFullYear();
  const safeName = escapeHtml(branding.productName);
  const aux = branding.footerAuxText
    ? `<p style="margin: 8px 0 0 0; font-size: 11px; color: ${EMAIL_MUTED};">${escapeHtml(branding.footerAuxText)}</p>`
    : '';
  return `
              <tr>
                <td align="center" style="padding: 20px 40px 28px 40px; font-family: ${EMAIL_FONT_STACK};">
                  <p style="margin: 0; font-size: 12px; color: ${EMAIL_MUTED};">
                    © ${year} ${safeName}. All rights reserved.
                  </p>
                  ${aux}
                </td>
              </tr>`;
}

export function emailFooterText(branding: EmailBranding): string {
  const year = new Date().getFullYear();
  const lines = [`© ${year} ${branding.productName}. All rights reserved.`];
  if (branding.footerAuxText) {
    lines.push(branding.footerAuxText);
  }
  return lines.join('\n');
}
