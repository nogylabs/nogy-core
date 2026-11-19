import type { EmailBranding } from '../../branding/branding.types.js';
import type { PasswordResetEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function passwordResetBodyFragment(ctx: PasswordResetEmailContext, branding: EmailBranding): string {
  const productName = branding.productName;
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Reset Your Password</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    A password reset was requested for your ${escapeHtml(productName)} account. Click the button below to reset your password:
                  </p>
                </td>
              </tr>
              ${emailButtonPartial({
                label: 'Reset Password',
                href: escapeHtml(ctx.resetUrl),
                backgroundColor: branding.primary,
                color: branding.primaryFg,
              })}
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 20px; color: #6b7280;">
                    Or copy and paste this link into your browser:
                  </p>
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #6b7280; word-break: break-all;">
                    <a href="${escapeHtml(ctx.resetUrl)}" style="color: #3b82f6; text-decoration: none;">${escapeHtml(ctx.resetUrl)}</a>
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 20px 40px 40px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    This reset link will expire in <strong>${expiryText}</strong>. If you didn't request a password reset, please ignore this email.
                  </p>
                </td>
              </tr>`;
}

export function passwordResetBodyText(ctx: PasswordResetEmailContext, productName: string): string {
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `Reset Your ${productName} Password

A password reset was requested for your ${productName} account. To reset your password, please visit the following link:

${ctx.resetUrl}

This reset link will expire in ${expiryText}.

If you didn't request a password reset, please ignore this email.`.trim();
}
