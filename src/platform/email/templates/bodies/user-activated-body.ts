import type { EmailBranding } from '../../branding/branding.types.js';
import type { UserActivatedEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function userActivatedBodyFragment(ctx: UserActivatedEmailContext, branding: EmailBranding): string {
  const productName = branding.productName;
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Your account is active</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Hi ${escapeHtml(ctx.displayName)},
                  </p>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Your ${escapeHtml(productName)} account is activated and ready to use. You can sign in with the email and password you chose during activation.
                  </p>
                  <p style="margin: 0 0 24px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Open ${escapeHtml(productName)} in your browser:
                  </p>
                </td>
              </tr>
              ${emailButtonPartial({
                label: `Sign in to ${escapeHtml(productName)}`,
                href: escapeHtml(ctx.loginUrl),
                backgroundColor: branding.primary,
                color: branding.primaryFg,
              })}
              <tr>
                <td style="padding: 0 40px 40px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 20px; color: #6b7280;">
                    Or copy and paste this link:
                  </p>
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #6b7280; word-break: break-all;">
                    <a href="${escapeHtml(ctx.loginUrl)}" style="color: #3b82f6; text-decoration: none;">${escapeHtml(ctx.loginUrl)}</a>
                  </p>
                </td>
              </tr>`;
}

export function userActivatedBodyText(ctx: UserActivatedEmailContext, productName: string): string {
  return `Hi ${ctx.displayName},

Your ${productName} account is activated and ready to use. You can sign in with the email and password you chose during activation.

Sign in: ${ctx.loginUrl}`.trim();
}
