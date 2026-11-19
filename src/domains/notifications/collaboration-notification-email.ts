import type { EmailBranding } from '../../platform/email/branding/branding.types.js';
import prisma from '../../platform/persistence/prisma.js';
import { buildEmailBranding } from '../../platform/email/branding/build-email-branding.js';
import { getFrontendBaseUrl } from '../../platform/email/frontend-url.js';
import { collaborationNotificationBodyFragment } from '../../platform/email/templates/bodies/collaboration-notification-body.js';
import { baseEmailLayout } from '../../platform/email/templates/layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from '../../platform/email/templates/partials/email-footer.js';
import { emailHeaderPartial } from '../../platform/email/templates/partials/email-header.js';

export async function loadCollaborationEmailBranding(): Promise<EmailBranding> {
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: {
      logoData: true,
      logoMimeType: true,
      applicationName: true,
      fromName: true,
      fromEmail: true,
      replyToEmail: true,
      appearancePreset: true,
      appearanceCustomSidebar: true,
      appearanceCustomSidebarFg: true,
      appearanceCustomPrimary: true,
      appearanceCustomPrimaryFg: true,
    },
  });
  return buildEmailBranding(row, getFrontendBaseUrl());
}

/** Shown below the CTA block — workspace collaboration mail (NG-098). */
export const COLLABORATION_EMAIL_DISCLAIMER =
  'You are receiving this email because of your workspace notification settings. If you did not expect it, adjust notifications in the workspace or contact an administrator.';

export type CollaborationEmailComposeParams = {
  documentTitle: string;
  preheader: string;
  subject: string;
  headline: string;
  /** Plain-text lines for the `text/plain` part (and default HTML intro if `introInnerHtml` is omitted). */
  introParagraphs: string[];
  /** Rich HTML for intro block (same `<td>` as headline). Caller escapes user values (e.g. `htmlStrong`). */
  introInnerHtml?: string;
  detailLines?: string[];
  /** Omitted for recipients who cannot open the linked page. */
  primaryCta?: { label: string; href: string };
  /** When omitted, `COLLABORATION_EMAIL_DISCLAIMER` is used so layout matches lifecycle mail. */
  disclaimerText?: string;
};

export function composeCollaborationNotificationEmail(
  branding: EmailBranding,
  params: CollaborationEmailComposeParams,
): { subject: string; html: string; text: string } {
  const disclaimer = params.disclaimerText ?? COLLABORATION_EMAIL_DISCLAIMER;
  const body = collaborationNotificationBodyFragment({
    headline: params.headline,
    introParagraphs: params.introInnerHtml ? undefined : params.introParagraphs,
    introInnerHtml: params.introInnerHtml,
    detailLines: params.detailLines,
    primaryCta: params.primaryCta,
    ctaBackgroundColor: branding.primary,
    ctaColor: branding.primaryFg,
    disclaimerText: disclaimer,
  });
  const cardRowsHtml = emailHeaderPartial(branding) + body + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: params.documentTitle,
    preheader: params.preheader,
    cardRowsHtml,
  });
  const textParts = [
    params.headline,
    '',
    ...params.introParagraphs,
    ...(params.detailLines ?? []),
    ...(params.primaryCta ? ['', `${params.primaryCta.label}: ${params.primaryCta.href}`] : []),
    '',
    disclaimer,
    '',
    emailFooterText(branding),
  ];
  const text = textParts.join('\n');
  return { subject: params.subject, html, text };
}
