import type { ActivationEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function activationBodyFragment(ctx: ActivationEmailContext): string {
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Welcome to NoGira!</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Your NoGira account has been created. To activate your account and set your password, please click the button below:
                  </p>
                </td>
              </tr>
              ${emailButtonPartial({ label: 'Activate Account', href: escapeHtml(ctx.activationUrl) })}
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 20px; color: #6b7280;">
                    Or copy and paste this link into your browser:
                  </p>
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #6b7280; word-break: break-all;">
                    <a href="${escapeHtml(ctx.activationUrl)}" style="color: #3b82f6; text-decoration: none;">${escapeHtml(ctx.activationUrl)}</a>
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 20px 40px 40px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    This activation link will expire in <strong>${expiryText}</strong>. If you didn't request this account, please ignore this email.
                  </p>
                </td>
              </tr>`;
}

export function activationBodyText(ctx: ActivationEmailContext): string {
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `Welcome to NoGira!

Your NoGira account has been created. To activate your account and set your password, please visit the following link:

${ctx.activationUrl}

This activation link will expire in ${expiryText}.

If you didn't request this account, please ignore this email.`.trim();
}
