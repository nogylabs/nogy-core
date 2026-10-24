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
    emailHeaderPartial(branding) + userActivatedBodyFragment(ctx, branding.productName) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: `Your ${branding.productName} account is active`,
    preheader: `Your account is ready — sign in to ${branding.productName}.`,
    cardRowsHtml,
  });
  const text = `${userActivatedBodyText(ctx, branding.productName)}\n\n${emailFooterText(branding)}`;
  return {
    subject: `Your ${branding.productName} account is active`,
    html,
    text,
    metadata: { templateKey: 'user_activated', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
