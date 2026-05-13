import type { EmailBranding } from '../branding/branding.types.js';
import type { UserActivatedEmailContext } from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { userActivatedBodyFragment, userActivatedBodyText } from './bodies/user-activated-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composeUserActivatedEmail(
  ctx: UserActivatedEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) + userActivatedBodyFragment(ctx) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'Your NoGira account is active',
    preheader: 'Your account is ready — sign in to NoGira.',
    cardRowsHtml,
  });
  const text = `${userActivatedBodyText(ctx)}\n\n${emailFooterText(branding)}`;
  return {
    subject: 'Your NoGira account is active',
    html,
    text,
    metadata: { templateKey: 'user_activated', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
