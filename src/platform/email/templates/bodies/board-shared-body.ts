import type { EmailBranding } from '../../branding/branding.types.js';
import type { BoardSharedEmailContext } from '../email-contexts.js';
import { escapeHtml } from '../html-escape.js';
import { emailButtonPartial } from '../partials/email-button.js';
import { EMAIL_HEADING, EMAIL_TEXT } from '../partials/email-styles.js';

export function boardSharedBodyFragment(ctx: BoardSharedEmailContext, branding: EmailBranding): string {
  const sharer = escapeHtml(ctx.sharerEmail);
  const board = escapeHtml(ctx.boardName);
  const ws = escapeHtml(ctx.workspaceName);
  const urlAttr = escapeHtml(ctx.boardUrl);
  return `
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: ${EMAIL_HEADING};">Board shared</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: ${EMAIL_TEXT};">
                    ${sharer} shared the board <strong>"${board}"</strong> with you.
                  </p>
                  <p style="margin: 0 0 8px 0; font-size: 14px; line-height: 22px; color: #6b7280;">
                    This board is in the workspace: ${ws}
                  </p>
                </td>
              </tr>
              ${emailButtonPartial({
                label: 'View board',
                href: urlAttr,
                backgroundColor: branding.primary,
                color: branding.primaryFg,
              })}`;
}

export function boardSharedBodyText(ctx: BoardSharedEmailContext): string {
  return `${ctx.sharerEmail} shared the board "${ctx.boardName}" with you.

This board is in the workspace: ${ctx.workspaceName}

View board: ${ctx.boardUrl}`.trim();
}
