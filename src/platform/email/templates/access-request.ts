import type { EmailBranding } from '../branding/branding.types.js';
import type {
  AccessRequestAdminEmailContext,
  AccessRequestDecisionEmailContext,
  AccessRequestSubmittedEmailContext,
} from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { accessRequestAdminBodyFragment, accessRequestAdminBodyText } from './bodies/access-request-admin-body.js';
import {
  accessRequestDecisionBodyFragment,
  accessRequestDecisionBodyText,
} from './bodies/access-request-decision-body.js';
import {
  accessRequestSubmittedBodyFragment,
  accessRequestSubmittedBodyText,
} from './bodies/access-request-submitted-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composeAccessRequestSubmittedEmail(
  ctx: AccessRequestSubmittedEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) +
    accessRequestSubmittedBodyFragment(ctx, branding.productName) +
    emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'Access Request Received',
    preheader: `We received your ${branding.productName} access request.`,
    cardRowsHtml,
  });
  const text = `${accessRequestSubmittedBodyText(ctx, branding.productName)}\n\n${emailFooterText(branding)}`;
  return {
    subject: 'Access Request Received',
    html,
    text,
    metadata: { templateKey: 'access_request_submitted', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}

export function composeAccessRequestAdminEmail(
  ctx: AccessRequestAdminEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const cardRowsHtml =
    emailHeaderPartial(branding) + accessRequestAdminBodyFragment(ctx) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'New Access Request',
    preheader: `A new access request was submitted in ${branding.productName}.`,
    cardRowsHtml,
  });
  const text = `${accessRequestAdminBodyText(ctx)}\n\n${emailFooterText(branding)}`;
  return {
    subject: `New Access Request - ${branding.productName}`,
    html,
    text,
    metadata: { templateKey: 'access_request_admin', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}

export function composeAccessRequestDecisionEmail(
  ctx: AccessRequestDecisionEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const isApproved = ctx.decision === 'approved';
  const subject = isApproved
    ? `Your ${branding.productName} access request was approved`
    : `Update on your ${branding.productName} access request`;
  const cardRowsHtml =
    emailHeaderPartial(branding) + accessRequestDecisionBodyFragment(ctx, branding.productName) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: isApproved ? 'Access request approved' : 'Access request update',
    preheader: isApproved
      ? 'Your access request was approved — check your email for next steps.'
      : `An update on your ${branding.productName} access request.`,
    cardRowsHtml,
  });
  const text = `${accessRequestDecisionBodyText(ctx, branding.productName)}\n\n${emailFooterText(branding)}`;
  return {
    subject,
    html,
    text,
    metadata: {
      templateKey: isApproved ? 'access_request_decision_approved' : 'access_request_decision_denied',
      templateVersion: EMAIL_TEMPLATE_VERSION,
    },
  };
}
