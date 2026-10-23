import type { AccessRequestDecisionEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

function notesBlock(notes: string): string {
  const safe = escapeHtml(notes);
  return `
                  <div style="background-color: #f9fafb; border-left: 4px solid #6b7280; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: ${EMAIL_HEADING};">Notes:</p>
                    <p style="margin: 0; font-size: 14px; color: ${EMAIL_TEXT}; white-space: pre-wrap;">${safe}</p>
                  </div>`;
}

export function accessRequestDecisionBodyFragment(ctx: AccessRequestDecisionEmailContext, productName: string): string {
  const isApproved = ctx.decision === 'approved';
  const statusColor = isApproved ? '#10b981' : '#6b7280';
  const headline = isApproved ? 'Access request approved' : 'Access request update';
  const bannerText = isApproved
    ? 'Your access request has been approved.'
    : 'Your access request was not approved at this time.';
  const greet = escapeHtml(ctx.fullName || ctx.email);
  const iu = ctx.instanceUrl;
  const loginUrl = `${iu}/login`;
  const reqUrl = `${iu}/access-request`;
  const iuDisplay = escapeHtml(iu);

  const mainHtml = isApproved
    ? `
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Your access request was <strong>approved</strong>. You will receive a separate email with the subject <strong>Activate Your ${escapeHtml(productName)} Account</strong>. Open that message and use the link there to set your password and sign in.
                  </p>
                  <p style="margin: 16px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    After you finish activation, you can sign in at:
                    <a href="${loginUrl}" style="color: #3b82f6; text-decoration: none; word-break: break-all;">${iuDisplay}/login</a>
                  </p>`
    : `
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    We reviewed your request and it was not approved at this time. This only reflects this request; you can still submit a new access request if your situation changes.
                  </p>
                  <p style="margin: 16px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    If you need help, contact your workspace or instance administrator.
                  </p>
                  <p style="margin: 16px 0 0 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Request page: <a href="${reqUrl}" style="color: #3b82f6; text-decoration: none; word-break: break-all;">${iuDisplay}/access-request</a>
                  </p>`;

  const notesHtml = ctx.notes ? notesBlock(ctx.notes) : '';

  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">${headline}</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Hi ${greet},
                  </p>
                  <div style="background-color: ${isApproved ? '#d1fae5' : '#f3f4f6'}; border-left: 4px solid ${statusColor}; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0; font-size: 16px; font-weight: 600; color: ${isApproved ? statusColor : EMAIL_TEXT};">
                      ${bannerText}
                    </p>
                  </div>
                  ${mainHtml}
                  ${notesHtml}
                </td>
              </tr>`;
}

export function accessRequestDecisionBodyText(ctx: AccessRequestDecisionEmailContext, productName: string): string {
  const isApproved = ctx.decision === 'approved';
  const greet = ctx.fullName || ctx.email;
  const login = `${ctx.instanceUrl}/login`;
  const req = `${ctx.instanceUrl}/access-request`;
  const notes = ctx.notes ? `\nNotes from the reviewer:\n${ctx.notes}\n` : '\n';
  if (isApproved) {
    return `Access Request Approved

Hi ${greet},

Your access request was approved.

You will receive a separate email with the subject "Activate Your ${productName} Account". Use the link in that message to set your password and sign in.

After activation, sign in at: ${login}
${notes}`.trim();
  }
  return `Access Request Update

Hi ${greet},

We reviewed your request and it was not approved at this time. You can submit a new access request if your situation changes.

If you need help, contact your workspace or instance administrator.

Access request page: ${req}
${notes}`.trim();
}
