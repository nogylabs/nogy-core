export type InstanceSettingsBrandingSource = {
  logoData?: string | null;
  logoMimeType?: string | null;
  applicationName?: string | null;
  fromName?: string | null;
  fromEmail?: string | null;
  replyToEmail?: string | null;
  /** Org appearance — optional; defaults to LIGHT shell. */
  appearancePreset?: string | null;
  appearanceCustomSidebar?: string | null;
  appearanceCustomSidebarFg?: string | null;
  appearanceCustomPrimary?: string | null;
  appearanceCustomPrimaryFg?: string | null;
};

export type EmailCidAttachment = {
  cid: 'nogira-logo';
  filename: string;
  content: Buffer;
  contentType: string;
};

/** Atomic branding: HTML and attachments always produced together. */
export type EmailBranding = {
  logoHtml: string;
  productName: string;
  supportEmail?: string;
  baseUrl: string;
  footerAuxText?: string;
  /** Empty when logoHtml is text fallback; length 1 when logoHtml uses cid:nogira-logo. */
  attachments: EmailCidAttachment[];
  /** Primary button (CTA) — Settings Primary button. */
  primary: string;
  /** Primary button text. */
  primaryFg: string;
  /** Email header strip — Settings Sidebar background. */
  headerBg: string;
  /** Product name / header text — Settings Sidebar text. */
  headerFg: string;
};
