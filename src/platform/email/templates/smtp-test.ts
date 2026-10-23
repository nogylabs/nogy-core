import type { EmailBranding } from '../branding/branding.types.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';
import { EMAIL_TEXT } from './partials/email-styles.js';

function smtpTestBodyFragment(): string {
  return `
              <tr>
                <td style="padding: 40px 40px 40px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: #111827;">SMTP configuration test</h1>
                  <p style="margin: 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    This is a test email. You have successfully configured your SMTP settings.
                  </p>
                </td>
              </tr>`;
}

function smtpTestBodyText(): string {
  return `SMTP configuration test

This is a test email. You have successfully configured your SMTP settings.`.trim();
}

export function composeSmtpTestEmail(branding: EmailBranding): EmailTemplateResult {
  const cardRowsHtml = emailHeaderPartial(branding) + smtpTestBodyFragment() + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'SMTP Configuration Test',
    preheader: `Verify your ${branding.productName} SMTP settings.`,
    cardRowsHtml,
  });
  const text = `${smtpTestBodyText()}\n\n${emailFooterText(branding)}`;
  return {
    subject: 'SMTP Configuration Test',
    html,
    text,
    metadata: { templateKey: 'smtp_test', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
