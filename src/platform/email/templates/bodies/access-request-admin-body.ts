import type { AccessRequestAdminEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function accessRequestAdminBodyFragment(ctx: AccessRequestAdminEmailContext): string {
  const name = escapeHtml(ctx.requesterName);
  const em = escapeHtml(ctx.requesterEmail);
  const reason = escapeHtml(ctx.reason);
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">New Access Request</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    A new access request has been submitted:
                  </p>
                  <div style="background-color: #f9fafb; border-left: 4px solid #3b82f6; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: ${EMAIL_HEADING};">Requester:</p>
                    <p style="margin: 0 0 16px 0; font-size: 14px; color: ${EMAIL_TEXT};">${name} (${em})</p>
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: ${EMAIL_HEADING};">Reason:</p>
                    <p style="margin: 0; font-size: 14px; color: ${EMAIL_TEXT}; white-space: pre-wrap;">${reason}</p>
                  </div>
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Please review this request in the admin panel.
                  </p>
                </td>
              </tr>`;
}

export function accessRequestAdminBodyText(ctx: AccessRequestAdminEmailContext): string {
  return `New Access Request

A new access request has been submitted:

Requester: ${ctx.requesterName} (${ctx.requesterEmail})

Reason:
${ctx.reason}

Please review this request in the admin panel.`.trim();
}
