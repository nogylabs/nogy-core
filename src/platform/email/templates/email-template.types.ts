/**
 * Canonical render envelope for transactional email (NG-200).
 * Transport and NG-096 EMAIL_DELIVERY persist subject + html + text as rendered snapshot.
 */
export type EmailTemplateMetadata = {
  templateKey: string;
  templateVersion?: number;
};

export type EmailTemplateResult = {
  subject: string;
  html: string;
  text: string;
  preheader?: string;
  metadata?: EmailTemplateMetadata;
};

/** Bump when breaking copy or layout for a family (forensics / migrations). */
export const EMAIL_TEMPLATE_VERSION = 1 as const;
