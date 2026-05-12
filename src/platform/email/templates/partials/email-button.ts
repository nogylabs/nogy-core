export type EmailButtonParams = {
  label: string;
  href: string;
};

/** Primary CTA row — single implementation (NG-200). */
export function emailButtonPartial(params: EmailButtonParams): string {
  const { label, href } = params;
  return `
              <tr>
                <td style="padding: 0 40px 30px 40px;" align="center">
                  <a href="${href}" style="display: inline-block; padding: 14px 28px; background-color: #111827; color: #ffffff; text-decoration: none; border-radius: 8px; font-size: 16px; font-weight: 500;">
                    ${label}
                  </a>
                </td>
              </tr>`;
}
