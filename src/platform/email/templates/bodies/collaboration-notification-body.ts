import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { emailFallbackLinkPartial } from '../partials/email-fallback-link-partial.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export type CollaborationNotificationBodyParams = {
  headline: string;
  /** Plain-text paragraphs — escaped for HTML; also used for plain-text MIME part. */
  introParagraphs?: string[];
  /** When set, replaces default intro `<p>` rendering (caller must escape user data, e.g. via `htmlStrong`). */
  introInnerHtml?: string;
  detailLines?: string[];
  primaryCta?: { label: string; href: string };
  /** Org Primary button colours (NGDEV-369-P6). */
  ctaBackgroundColor: string;
  ctaColor: string;
  disclaimerText?: string;
};

/** Inner card rows for workspace/activity queue mail — layout parity with `activation-body.ts` (NG-098). */
export function collaborationNotificationBodyFragment(params: CollaborationNotificationBodyParams): string {
  const headline = escapeHtml(params.headline);
  const pIntro = `margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};`;
  const intro = params.introInnerHtml
    ? params.introInnerHtml
    : (params.introParagraphs ?? [])
        .map(
          (t) =>
            `<p style="${pIntro}">${escapeHtml(t)}</p>`,
        )
        .join('');
  const details = (params.detailLines ?? [])
    .map(
      (t) =>
        `<p style="margin: 0 0 12px 0; font-size: 14px; line-height: 22px; color: #6b7280;">${escapeHtml(t)}</p>`,
    )
    .join('');
  const cta = params.primaryCta
    ? emailButtonPartial({
        label: escapeHtml(params.primaryCta.label),
        href: escapeHtml(params.primaryCta.href),
        backgroundColor: params.ctaBackgroundColor,
        color: params.ctaColor,
      })
    : '';
  const fallback = params.primaryCta ? emailFallbackLinkPartial(params.primaryCta.href) : '';
  const disclaimer = params.disclaimerText
    ? `
              <tr>
                <td style="padding: 20px 40px 40px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    ${escapeHtml(params.disclaimerText)}
                  </p>
                </td>
              </tr>`
    : '';
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">${headline}</h1>
                  ${intro}
                  ${details}
                </td>
              </tr>${cta}${fallback}${disclaimer}`;
}
