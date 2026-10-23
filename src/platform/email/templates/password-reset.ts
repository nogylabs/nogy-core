import type { EmailBranding } from '../branding/branding.types.js';
import type { PasswordResetEmailContext } from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { passwordResetBodyFragment, passwordResetBodyText } from './bodies/password-reset-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composePasswordResetEmail(
  ctx: PasswordResetEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) + passwordResetBodyFragment(ctx, branding.productName) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: `Reset Your ${branding.productName} Password`,
    preheader: `Reset your ${branding.productName} password using the link below.`,
    cardRowsHtml,
  });
  const text = `${passwordResetBodyText(ctx, branding.productName)}\n\n${emailFooterText(branding)}`;
  return {
    subject: `Reset Your ${branding.productName} Password`,
    html,
    text,
    metadata: { templateKey: 'password_reset', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
