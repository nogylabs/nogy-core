interface PasswordResetTemplateParams {
  resetLink: string;
  expiryText: string;
  logoHtml: string;
}

export function passwordResetTemplate(params: PasswordResetTemplateParams): { html: string; text: string } {
  const { resetLink, expiryText, logoHtml } = params;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Reset Your NoGira Password</title>
    </head>
    <body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f9fafb;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f9fafb; padding: 40px 0;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 12px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);">
              <tr>
                <td style="padding: 40px 40px 20px 40px;" align="center">
                  ${logoHtml}
                  <h1 style="margin: 20px 0 0 0; font-size: 24px; font-weight: 600; color: #111827;">Reset Your Password</h1>
                </td>
              </tr>
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 16px; line-height: 24px; color: #374151;">
                    A password reset was requested for your NoGira account. Click the button below to reset your password:
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 0 40px 30px 40px;" align="center">
                  <a href="${resetLink}" style="display: inline-block; padding: 14px 28px; background-color: #111827; color: #ffffff; text-decoration: none; border-radius: 8px; font-size: 16px; font-weight: 500;">
                    Reset Password
                  </a>
                </td>
              </tr>
              <tr>
                <td style="padding: 0 40px 20px 40px;">
                  <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 20px; color: #6b7280;">
                    Or copy and paste this link into your browser:
                  </p>
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #6b7280; word-break: break-all;">
                    <a href="${resetLink}" style="color: #3b82f6; text-decoration: none;">${resetLink}</a>
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 20px 40px 40px 40px; border-top: 1px solid #e5e7eb;">
                  <p style="margin: 0; font-size: 13px; line-height: 20px; color: #9ca3af;">
                    This reset link will expire in <strong>${expiryText}</strong>. If you didn't request a password reset, please ignore this email.
                  </p>
                </td>
              </tr>
            </table>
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
    </body>
    </html>
  `;

  const text = `
Reset Your NoGira Password

A password reset was requested for your NoGira account. To reset your password, please visit the following link:

${resetLink}

This reset link will expire in ${expiryText}.

If you didn't request a password reset, please ignore this email.

© ${new Date().getFullYear()} NoGira. All rights reserved.
  `.trim();

  return { html, text };
}
