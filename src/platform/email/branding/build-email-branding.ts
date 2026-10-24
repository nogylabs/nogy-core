import { escapeHtml } from '../templates/html-escape.js';
import type { EmailBranding, InstanceSettingsBrandingSource } from './branding.types.js';

export function emailProductName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed || 'NoGira';
}

function logoHtmlFromRow(
  logoData: string | null | undefined,
  logoMimeType: string | null | undefined,
  productName: string,
): string {
  const safeName = escapeHtml(productName);
  const title = `<h1 style="margin: 8px 0 0 0; font-size: 24px; font-weight: 600; color: #111827;">${safeName}</h1>`;
  if (!logoData || !logoMimeType) {
    return `<h1 style="margin: 0; font-size: 24px; font-weight: 600; color: #111827;">${safeName}</h1>`;
  }
  const src = logoData.startsWith('data:') ? logoData : `data:${logoMimeType};base64,${logoData}`;
  return `<img src="${src}" alt="${safeName}" style="max-width: 200px; height: auto; margin-bottom: 0;" />${title}`;
}

/**
 * Single builder for logo, product label, support line, and base URL used in footers/links.
 */
export function buildEmailBranding(
  row: InstanceSettingsBrandingSource | null | undefined,
  baseUrl: string,
): EmailBranding {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const productName = emailProductName(row?.applicationName);
  const support = row?.replyToEmail ?? row?.fromEmail ?? undefined;
  return {
    logoHtml: logoHtmlFromRow(row?.logoData, row?.logoMimeType, productName),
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
