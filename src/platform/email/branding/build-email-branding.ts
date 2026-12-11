import type {
  EmailBranding,
  InstanceSettingsBrandingSource,
} from './branding.types.js';

export type {
  EmailBranding,
  EmailCidAttachment,
  InstanceSettingsBrandingSource,
} from './branding.types.js';

export const LOGO_CID = 'nogira-logo' as const;

/** Align with UI shell defaults (loginTokens / shellVars). */
const DEFAULT_PRIMARY = '#111827';
const DEFAULT_PRIMARY_FG = '#ffffff';
const LIGHT_SIDEBAR = '#f6f7f9';
const LIGHT_SIDEBAR_FG = '#111827';
const STANDARD_SIDEBAR = '#0a0a0a';
const STANDARD_SIDEBAR_FG = '#ffffff';

const HEX6 = /^#[0-9A-Fa-f]{6}$/;

export function emailProductName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed || 'NoGira';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeLogoBytes(logoData: string): Buffer | null {
  try {
    const raw = logoData.startsWith('data:')
      ? logoData.slice(logoData.indexOf(',') + 1)
      : logoData;
    const buf = Buffer.from(raw, 'base64');
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

function hexOr(value: string | null | undefined, fallback: string): string {
  if (typeof value === 'string' && HEX6.test(value)) return value;
  return fallback;
}

/** Resolve org appearance chrome for email. */
export function resolveEmailAppearanceColors(
  row: InstanceSettingsBrandingSource | null | undefined,
): Pick<EmailBranding, 'primary' | 'primaryFg' | 'headerBg' | 'headerFg'> {
  const preset = String(row?.appearancePreset || 'LIGHT').toUpperCase();
  if (preset === 'CUSTOM') {
    return {
      primary: hexOr(row?.appearanceCustomPrimary, DEFAULT_PRIMARY),
      primaryFg: hexOr(row?.appearanceCustomPrimaryFg, DEFAULT_PRIMARY_FG),
      headerBg: hexOr(row?.appearanceCustomSidebar, LIGHT_SIDEBAR),
      headerFg: hexOr(row?.appearanceCustomSidebarFg, LIGHT_SIDEBAR_FG),
    };
  }
  if (preset === 'STANDARD') {
    return {
      primary: DEFAULT_PRIMARY,
      primaryFg: DEFAULT_PRIMARY_FG,
      headerBg: STANDARD_SIDEBAR,
      headerFg: STANDARD_SIDEBAR_FG,
    };
  }
  return {
    primary: DEFAULT_PRIMARY,
    primaryFg: DEFAULT_PRIMARY_FG,
    headerBg: LIGHT_SIDEBAR,
    headerFg: LIGHT_SIDEBAR_FG,
  };
}

const EMAIL_SAFE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg']);
const MAX_LOGO_BYTES = 512 * 1024;

/**
 * Build logo HTML + CID attachment atomically.
 * Never embeds data: URIs. Never returns cid HTML without a matching attachment.
 */
export function buildEmailBranding(
  row: InstanceSettingsBrandingSource | null | undefined,
  baseUrl: string,
): EmailBranding {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const productName = emailProductName(row?.applicationName);
  const support = row?.replyToEmail ?? row?.fromEmail ?? undefined;
  const safeName = escapeHtml(productName);
  const colors = resolveEmailAppearanceColors(row);
  const title = `<h1 style="margin: 8px 0 0 0; font-size: 24px; font-weight: 600; color: ${colors.headerFg};">${safeName}</h1>`;
  const fallbackHtml = `<h1 style="margin: 0; font-size: 24px; font-weight: 600; color: ${colors.headerFg};">${safeName}</h1>`;

  const base: EmailBranding = {
    logoHtml: fallbackHtml,
    productName,
    supportEmail: support ?? undefined,
    baseUrl: normalizedBase,
    footerAuxText: support ? `Support: ${support}` : undefined,
    attachments: [],
    ...colors,
  };

  const mime = row?.logoMimeType?.toLowerCase() || '';
  const data = row?.logoData;
  if (!data || !mime || !EMAIL_SAFE_MIME.has(mime)) {
    return base;
  }

  const content = decodeLogoBytes(data);
  if (!content || content.length > MAX_LOGO_BYTES) {
    return base;
  }

  const ext = mime.includes('png') ? 'png' : 'jpg';
  const filename = row?.logoData && row.applicationName ? `logo.${ext}` : `nogira-logo.${ext}`;

  return {
    ...base,
    logoHtml: `<img src="cid:${LOGO_CID}" alt="${safeName}" style="max-width: 200px; height: auto; margin-bottom: 0;" />${title}`,
    attachments: [
      {
        cid: LOGO_CID,
        filename,
        content,
        contentType: mime === 'image/jpg' ? 'image/jpeg' : mime,
      },
    ],
  };
}

export function defaultEmailBranding(baseUrl: string): EmailBranding {
  return buildEmailBranding(null, baseUrl);
}

/** Invariant checks for tests / send-path guards. */
export function assertAtomicBranding(branding: EmailBranding): void {
  const hasCid = branding.logoHtml.includes(`cid:${LOGO_CID}`);
  const n = branding.attachments.length;
  if (hasCid && (n !== 1 || branding.attachments[0]?.cid !== LOGO_CID || !branding.attachments[0]?.content?.length)) {
    throw new Error('Email branding invariant violated: cid HTML without matching attachment');
  }
  if (!hasCid && n !== 0) {
    throw new Error('Email branding invariant violated: attachments without cid HTML');
  }
  if (branding.logoHtml.includes('data:')) {
    throw new Error('Email branding invariant violated: data: URI not allowed');
  }
}
