interface AccessRequestConfirmationParams {
  email: string;
  fullName: string;
  logoHtml: string;
}

export function accessRequestConfirmationTemplate(params: AccessRequestConfirmationParams): { html: string; text: string } {
  const { email, fullName, logoHtml } = params;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 0;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);">
              <tr>
                <td align="center" style="padding: 40px 40px 20px 40px; background-color: #f9fafb;">
                  ${logoHtml}
                </td>
              </tr>
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: #111827;">Access Request Received</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Hi ${fullName || email},
                  </p>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Thank you for requesting access to NoGira. We have received your request and will review it shortly.
                  </p>
                  <p style="margin: 0; font-size: 16px; line-height: 24px; color: #374151;">
                    You will receive another email once your request has been reviewed.
                  </p>
                </td>
              </tr>
              <tr>
                <td align="center" style="padding: 20px 0;">
                  <p style="margin: 0; font-size: 12px; color: #9ca3af;">
                    © ${new Date().getFullYear()} NoGira. All rights reserved.
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

  const text = '';

  return { html, text };
}

interface AccessRequestNotificationParams {
  requesterName: string;
  requesterEmail: string;
  reason: string;
  logoHtml: string;
}

export function accessRequestNotificationTemplate(params: AccessRequestNotificationParams): { html: string; text: string } {
  const { requesterName, requesterEmail, reason, logoHtml } = params;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 0;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);">
              <tr>
                <td align="center" style="padding: 40px 40px 20px 40px; background-color: #f9fafb;">
                  ${logoHtml}
                </td>
              </tr>
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: #111827;">New Access Request</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: #374151;">
                    A new access request has been submitted:
                  </p>
                  <div style="background-color: #f9fafb; border-left: 4px solid #3b82f6; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: #111827;">Requester:</p>
                    <p style="margin: 0 0 16px 0; font-size: 14px; color: #374151;">${requesterName} (${requesterEmail})</p>
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: #111827;">Reason:</p>
                    <p style="margin: 0; font-size: 14px; color: #374151; white-space: pre-wrap;">${reason}</p>
                  </div>
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Please review this request in the admin panel.
                  </p>
                </td>
              </tr>
              <tr>
                <td align="center" style="padding: 20px 0;">
                  <p style="margin: 0; font-size: 12px; color: #9ca3af;">
                    © ${new Date().getFullYear()} NoGira. All rights reserved.
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

  const text = '';

  return { html, text };
}

interface AccessRequestDecisionParams {
  email: string;
  fullName: string;
  decision: 'approved' | 'denied';
  notes?: string | null;
  logoHtml: string;
}

export function accessRequestDecisionTemplate(params: AccessRequestDecisionParams): { html: string; text: string } {
  const { email, fullName, decision, notes, logoHtml } = params;

  const isApproved = decision === 'approved';
  const statusColor = isApproved ? '#10b981' : '#ef4444';
  const statusText = isApproved ? 'Approved' : 'Denied';

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 0;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);">
              <tr>
                <td align="center" style="padding: 40px 40px 20px 40px; background-color: #f9fafb;">
                  ${logoHtml}
                </td>
              </tr>
              <tr>
                <td style="padding: 40px 40px 20px 40px;">
                  <h1 style="margin: 0 0 20px 0; font-size: 24px; font-weight: 600; color: #111827;">Access Request ${statusText}</h1>
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Hi ${fullName || email},
                  </p>
                  <div style="background-color: ${isApproved ? '#d1fae5' : '#fee2e2'}; border-left: 4px solid ${statusColor}; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0; font-size: 16px; font-weight: 600; color: ${statusColor};">
                      Your access request has been ${statusText.toLowerCase()}.
                    </p>
                  </div>
                  ${isApproved ? `
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Your account has been created. Please check your email for activation instructions.
                  </p>
                  ` : `
                  <p style="margin: 20px 0 0 0; font-size: 16px; line-height: 24px; color: #374151;">
                    Unfortunately, your access request could not be approved at this time.
                  </p>
                  `}
                  ${notes ? `
                  <div style="background-color: #f9fafb; border-left: 4px solid #6b7280; padding: 16px; margin: 20px 0;">
                    <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600; color: #111827;">Notes:</p>
                    <p style="margin: 0; font-size: 14px; color: #374151; white-space: pre-wrap;">${notes}</p>
                  </div>
                  ` : ''}
                </td>
              </tr>
              <tr>
                <td align="center" style="padding: 20px 0;">
                  <p style="margin: 0; font-size: 12px; color: #9ca3af;">
                    © ${new Date().getFullYear()} NoGira. All rights reserved.
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

  const text = '';

  return { html, text };
}
