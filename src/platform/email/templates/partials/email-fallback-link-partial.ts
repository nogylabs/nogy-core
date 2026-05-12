import { escapeHtml } from '../html-escape.js';

/** “Or copy and paste…” row — shared by lifecycle + collaboration mail (NG-200 / NG-098). */
export function emailFallbackLinkPartial(url: string): string {
  const safe = escapeHtml(url);
  return `
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 20px; color: #6b7280;">
                    Or copy and paste this link into your browser:
                  </p>
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #6b7280; word-break: break-all;">
                    <a href="${safe}" style="color: #3b82f6; text-decoration: none;">${safe}</a>
                  </p>
                </td>
              </tr>`;
}
