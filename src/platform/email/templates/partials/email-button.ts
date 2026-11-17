export type EmailButtonParams = {
  label: string;
  href: string;
  /** Settings Primary button — NGDEV-369-P6 */
  backgroundColor: string;
  /** Settings Primary button text */
  color: string;
};

/** Primary CTA row — single implementation (NG-200); colours from org appearance. */
export function emailButtonPartial(params: EmailButtonParams): string {
  const { label, href, backgroundColor, color } = params;
  return `
              <tr>
                <td style="padding: 0 40px 30px 40px;" align="center">
                  <a href="${href}" style="display: inline-block; padding: 14px 28px; background-color: ${backgroundColor}; color: ${color}; text-decoration: none; border-radius: 8px; font-size: 16px; font-weight: 500;">
                    ${label}
                  </a>
                </td>
              </tr>`;
}
