import type { EmailBranding } from '../branding/branding.types.js';
import type { ActivationEmailContext } from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { activationBodyFragment, activationBodyText } from './bodies/activation-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composeActivationEmail(
  ctx: ActivationEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) + activationBodyFragment(ctx) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'Activate Your NoGira Account',
    preheader: 'Set your password and activate your NoGira account.',
    cardRowsHtml,
  });
  const text = `${activationBodyText(ctx)}\n\n${emailFooterText(branding)}`;
  return {
    subject: 'Activate Your NoGira Account',
    html,
    text,
    preheader: 'Set your password and activate your NoGira account.',
    metadata: { templateKey: 'activation', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
