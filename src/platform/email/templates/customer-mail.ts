import type { EmailBranding } from '../branding/branding.types.js';
import type { CustomerDeskMessageContext } from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { customerDeskMessageBodyFragment, customerDeskMessageBodyText } from './bodies/customer-desk-message-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composeCustomerDeskMessageEmail(
  ctx: CustomerDeskMessageContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) + customerDeskMessageBodyFragment(ctx, branding) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: ctx.subject,
    preheader: ctx.message.slice(0, 140),
    cardRowsHtml,
  });
  const text = `${customerDeskMessageBodyText(ctx)}\n\n${emailFooterText(branding)}`;
  return {
    subject: ctx.subject,
    html,
    text,
    preheader: ctx.message.slice(0, 140),
    metadata: { templateKey: 'customer_desk_message', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
