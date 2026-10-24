/** Narrow Prisma pick for `buildEmailBranding` — do not pass full InstanceSettings. */
export type InstanceSettingsBrandingSource = {
  logoData?: string | null;
  logoMimeType?: string | null;
  applicationName?: string | null;
  fromName?: string | null;
  fromEmail?: string | null;
  replyToEmail?: string | null;
};

export type EmailBranding = {
  logoHtml: string;
  productName: string;
  supportEmail?: string;
  baseUrl: string;
  footerAuxText?: string;
};
