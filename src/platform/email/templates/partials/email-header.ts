import type { EmailBranding } from '../../branding/branding.types.js';
import { EMAIL_FONT_STACK } from './email-styles.js';

export type EmailHeaderOptions = {
  /** Optional HTML block below logo (e.g. &lt;h1&gt; title) — must be safe/trusted or pre-escaped. */
  belowLogoHtml?: string;
};

/**
 * Logo strip row. `branding.logoHtml` is already img or fallback title from `buildEmailBranding`.
 * Header background = Sidebar background (NGDEV-369-P6).
 */
export function emailHeaderPartial(branding: EmailBranding, options?: EmailHeaderOptions): string {
  const below = options?.belowLogoHtml ?? '';
  return `
              <tr>
                <td align="center" style="padding: 40px 40px 20px 40px; background-color: ${branding.headerBg}; font-family: ${EMAIL_FONT_STACK};">
                  ${branding.logoHtml}
                  ${below}
                </td>
              </tr>`;
}
