import type { EmailBranding } from '../../branding/branding.types.js';
import type { ActivationEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { emailFallbackLinkPartial } from '../partials/email-fallback-link-partial.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function activationBodyFragment(ctx: ActivationEmailContext, branding: EmailBranding): string {
  const productName = branding.productName;
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Welcome to ${escapeHtml(productName)}!</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    Your ${escapeHtml(productName)} account has been created. To activate your account and set your password, please click the button below:
                  </p>
                </td>
              </tr>
              ${emailButtonPartial({
                label: 'Activate Account',
                href: escapeHtml(ctx.activationUrl),
                backgroundColor: branding.primary,
                color: branding.primaryFg,
              })}
              ${emailFallbackLinkPartial(ctx.activationUrl)}
              <tr>
                <td style="padding: 20px 40px 40px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    This activation link will expire in <strong>${expiryText}</strong>. If you didn't request this account, please ignore this email.
                  </p>
                </td>
              </tr>`;
}

export function activationBodyText(ctx: ActivationEmailContext, productName: string): string {
  const expiryText = ctx.expiryHours === 1 ? '1 hour' : `${ctx.expiryHours} hours`;
  return `Welcome to ${productName}!

Your ${productName} account has been created. To activate your account and set your password, please visit the following link:

${ctx.activationUrl}

This activation link will expire in ${expiryText}.

If you didn't request this account, please ignore this email.`.trim();
}
