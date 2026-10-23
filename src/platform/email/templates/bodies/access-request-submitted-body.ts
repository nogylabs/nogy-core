import type { AccessRequestSubmittedEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function accessRequestSubmittedBodyFragment(ctx: AccessRequestSubmittedEmailContext, productName: string): string {
  const greet = escapeHtml(ctx.fullName || ctx.email);
  const href = ctx.instanceUrl;
  const urlDisplay = escapeHtml(href);
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Access Request Received</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Hi ${greet},
                  </p>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Thank you for requesting access to ${escapeHtml(productName)}. We have received your request and will review it shortly.
                  </p>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    You can open this instance at any time using:
                  </p>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    <a href="${href}" style="color: #3b82f6; text-decoration: none; word-break: break-all;">${urlDisplay}</a>
                  </p>
                  <p style="margin: 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    We will email you again when your request has been approved or declined. Thank you for your patience.
                  </p>
                </td>
              </tr>`;
}

export function accessRequestSubmittedBodyText(ctx: AccessRequestSubmittedEmailContext, productName: string): string {
  const greet = ctx.fullName || ctx.email;
  return `Access Request Received

Hi ${greet},

Thank you for requesting access to ${productName}. We have received your request and will review it shortly.

This instance: ${ctx.instanceUrl}

We will email you again when your request has been approved or declined. Thank you for your patience.`.trim();
}
