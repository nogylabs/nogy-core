import type { EmailBranding, InstanceSettingsBrandingSource } from './branding.types.js';

function logoHtmlFromRow(logoData: string | null | undefined, logoMimeType: string | null | undefined): string {
  if (!logoData || !logoMimeType) {
    return `<h1 style="margin: 0; font-size: 24px; font-weight: 600; color: #111827;">NoGira</h1>`;
  }
  const src = logoData.startsWith('data:') ? logoData : `data:${logoMimeType};base64,${logoData}`;
  return `<img src="${src}" alt="Logo" style="max-width: 200px; height: auto; margin-bottom: 0;" />`;
}

/**
 * Single builder for logo, product label, support line, and base URL used in footers/links.
 */
export function buildEmailBranding(
  row: InstanceSettingsBrandingSource | null | undefined,
  baseUrl: string,
): EmailBranding {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const productName = row?.fromName?.trim() || 'NoGira';
  const support = row?.replyToEmail ?? row?.fromEmail ?? undefined;
  return {
    logoHtml: logoHtmlFromRow(row?.logoData, row?.logoMimeType),
    productName,
    supportEmail: support ?? undefined,
    baseUrl: normalizedBase,
    footerAuxText: support ? `Support: ${support}` : undefined,
  };
}

/** Default branding when instance row is unavailable (e.g. SMTP probe with ad-hoc transport). */
export function defaultEmailBranding(baseUrl: string): EmailBranding {
  return buildEmailBranding(null, baseUrl);
}
