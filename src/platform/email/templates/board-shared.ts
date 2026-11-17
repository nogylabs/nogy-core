import type { EmailBranding } from '../branding/branding.types.js';
import type { BoardSharedEmailContext } from './email-contexts.js';
import { EMAIL_TEMPLATE_VERSION, type EmailTemplateResult } from './email-template.types.js';
import { boardSharedBodyFragment, boardSharedBodyText } from './bodies/board-shared-body.js';
import { baseEmailLayout } from './layouts/base-email-layout.js';
import { emailFooterPartial, emailFooterText } from './partials/email-footer.js';
import { emailHeaderPartial } from './partials/email-header.js';

export function composeBoardSharedEmail(
  ctx: BoardSharedEmailContext,
  branding: EmailBranding,
): EmailTemplateResult {
  const subject = `${ctx.sharerEmail} shared a Kanban board with you`;
  const cardRowsHtml =
    emailHeaderPartial(branding) + boardSharedBodyFragment(ctx, branding) + emailFooterPartial(branding);
  const html = baseEmailLayout({
    documentTitle: 'Board shared',
    preheader: `${ctx.sharerEmail} shared a board with you in ${branding.productName}.`,
    cardRowsHtml,
  });
  const text = `${boardSharedBodyText(ctx)}\n\n${emailFooterText(branding)}`;
  return {
    subject,
    html,
    text,
    metadata: { templateKey: 'board_shared', templateVersion: EMAIL_TEMPLATE_VERSION },
  };
}
