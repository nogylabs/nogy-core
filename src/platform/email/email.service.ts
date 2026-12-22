import nodemailer from 'nodemailer';
import prisma from '../persistence/prisma.js';
import { assertAtomicBranding, buildEmailBranding } from './branding/build-email-branding.js';
import type { EmailCidAttachment } from './branding/branding.types.js';
import { getFrontendBaseUrl } from './frontend-url.js';
import { composeActivationEmail } from './templates/activation.js';
import {
  composeAccessRequestAdminEmail,
  composeAccessRequestDecisionEmail,
  composeAccessRequestSubmittedEmail,
} from './templates/access-request.js';
import { composePasswordResetEmail } from './templates/password-reset.js';
import { composeCustomerDeskMessageEmail } from './templates/customer-mail.js';
import { composeSmtpTestEmail } from './templates/smtp-test.js';
import type { EmailTemplateResult } from './templates/email-template.types.js';
import { composeUserActivatedEmail } from './templates/user-activated.js';
import { isManagedSmtp, managedSmtp, transportSecurity, smtpConfigFromEnv, type SmtpEnvConfig } from './smtp-env.js';

export type { EmailTemplateResult } from './templates/email-template.types.js';

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

const INSTANCE_BRANDING_SELECT = {
  logoData: true,
  logoMimeType: true,
  applicationName: true,
  fromName: true,
  fromEmail: true,
  replyToEmail: true,
  appearancePreset: true,
  appearanceCustomSidebar: true,
  appearanceCustomSidebarFg: true,
  appearanceCustomPrimary: true,
  appearanceCustomPrimaryFg: true,
} as const;

const INSTANCE_SMTP_SELECT = {
  smtpEnabled: true,
  smtpHost: true,
  smtpPort: true,
  smtpUsername: true,
  smtpPassword: true,
  smtpSecure: true,
  fromEmail: true,
  fromName: true,
  replyToEmail: true,
} as const;

export type EffectiveSmtp = SmtpEnvConfig & { source: 'instance' | 'env' };

/**
 * A hosted managed sender is authoritative. For other installations an enabled complete row wins.
 * Otherwise a complete NOGY_SMTP_* / SMTP_PASS Docker block is used.
 */
export async function resolveEffectiveSmtp(): Promise<EffectiveSmtp | null> {
  if (isManagedSmtp()) {
    const config = managedSmtp();
    return config ? { ...config, source: 'env' } : null;
  }
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: INSTANCE_SMTP_SELECT,
  });

  if (
    settings?.smtpEnabled &&
    settings.smtpHost &&
    settings.smtpPort &&
    settings.smtpUsername &&
    settings.smtpPassword
  ) {
    return {
      host: settings.smtpHost,
      port: settings.smtpPort,
      secure: settings.smtpSecure || false,
      username: settings.smtpUsername,
      password: settings.smtpPassword,
      fromEmail: settings.fromEmail || settings.smtpUsername,
      fromName: settings.fromName,
      replyToEmail: settings.replyToEmail || settings.fromEmail,
      source: 'instance',
    };
  }

  const fromEnv = smtpConfigFromEnv();
  return fromEnv ? { ...fromEnv, source: 'env' } : null;
}

/** True when instance SMTP or the Docker SMTP block can build a transport. */
export async function isInstanceSmtpOutboundReady(): Promise<boolean> {
  return Boolean(await resolveEffectiveSmtp());
}

/** DB-backed SMTP + `verify()` — optional preflight (e.g. UI test send); not required for worker startup. */
export async function verifyInstanceSmtpTransport(): Promise<void> {
  const transporter = await getTransporter();
  await transporter.verify();
}

function createTransport(smtp: EffectiveSmtp) {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...transportSecurity(),
    auth: {
      user: smtp.username,
      pass: smtp.password,
    },
  });
}

async function getTransporter() {
  const smtp = await resolveEffectiveSmtp();
  if (!smtp) {
    throw new Error('SMTP is not configured or enabled');
  }
  return createTransport(smtp);
}

async function loadInstanceBrandingRow() {
  return prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: INSTANCE_BRANDING_SELECT,
  });
}

export type SendEmailResult = {
  sent: boolean;
  messageId: string | null;
  accepted: string[];
};

function smtpAddress(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'address' in value) {
    const address = (value as { address?: unknown }).address;
    if (typeof address === 'string') return address;
  }
  return '';
}

/** Transport-only: used by `notification-worker` and generic sends (NG-200). */
export async function sendEmail(options: EmailOptions): Promise<SendEmailResult> {
  const failed: SendEmailResult = { sent: false, messageId: null, accepted: [] };
  try {
    const smtp = await resolveEffectiveSmtp();
    if (!smtp) {
      throw new Error('SMTP is not configured or enabled');
    }
    const transporter = createTransport(smtp);

    const mailOptions: Record<string, unknown> = {
      from: smtp.fromName ? `"${smtp.fromName}" <${smtp.fromEmail}>` : smtp.fromEmail,
      to: options.to,
      subject: options.subject,
      text: options.text || '',
      html: options.html,
    };

    if (smtp.replyToEmail) {
      mailOptions.replyTo = smtp.replyToEmail;
    }

    const info = await transporter.sendMail(mailOptions as Parameters<typeof transporter.sendMail>[0]);
    const accepted = (info.accepted ?? []).map(smtpAddress).filter(Boolean);
    const messageId = info.messageId ?? null;
    if (accepted.length === 0) {
      console.error(`[EMAIL] SMTP accepted no recipients for ${options.to}: ${messageId || 'no message id'}`);
      return { sent: false, messageId, accepted };
    }
    console.log(`[EMAIL] Message sent to ${options.to}: ${messageId || 'unknown'}`);
    return { sent: true, messageId, accepted };
  } catch (error) {
    console.error(`[EMAIL] Failed to send email to ${options.to}:`, error);
    return failed;
  }
}

function nodemailerAttachments(attachments: EmailCidAttachment[]) {
  return attachments.map((a) => ({
    filename: a.filename,
    content: a.content,
    contentType: a.contentType,
    cid: a.cid,
  }));
}

async function deliverInstanceEmail(
  to: string,
  result: EmailTemplateResult,
  attachments: EmailCidAttachment[] = [],
): Promise<boolean> {
  try {
    const smtp = await resolveEffectiveSmtp();
    if (!smtp?.fromEmail) {
      console.error('[EMAIL] From email not configured');
      return false;
    }
    const transporter = createTransport(smtp);

    if (result.metadata?.templateKey) {
      console.log(`[EMAIL] templateKey=${result.metadata.templateKey} to=${to}`);
    }

    const mailOptions: Record<string, unknown> = {
      from: smtp.fromName ? `"${smtp.fromName}" <${smtp.fromEmail}>` : smtp.fromEmail,
      to,
      subject: result.subject,
      text: result.text,
      html: result.html,
    };

    if (attachments.length > 0) {
      mailOptions.attachments = nodemailerAttachments(attachments);
    }

    if (smtp.replyToEmail) {
      mailOptions.replyTo = smtp.replyToEmail;
    }

    const info = await transporter.sendMail(mailOptions as Parameters<typeof transporter.sendMail>[0]);
    console.log(`[EMAIL] Message sent to ${to}: ${info?.messageId || 'unknown'}`);
    return true;
  } catch (error) {
    console.error(`[EMAIL] Failed to send email to ${to}:`, error);
    return false;
  }
}

async function deliverInstanceEmailOrThrow(
  to: string,
  result: EmailTemplateResult,
  attachments: EmailCidAttachment[] = [],
): Promise<void> {
  const ok = await deliverInstanceEmail(to, result, attachments);
  if (!ok) {
    throw new Error('Failed to send email');
  }
}

function portalSignInUrl(portalUrl: string, hash: string) {
  const base = portalUrl.replace(/\/+$/, '');
  return (base.endsWith('/sign-in') ? base : `${base}/sign-in`) + hash;
}

export async function sendActivationEmail(email: string, token: string, tokenTTLHours: number, portalUrl?:string, returnState?:string): Promise<boolean> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composeActivationEmail(
    {
      activationUrl: portalUrl ? portalSignInUrl(portalUrl, `#activate.${token}${returnState?'.'+returnState:''}`) : `${getFrontendBaseUrl()}/activate/${token}`,
      expiryHours: tokenTTLHours,
    },
    branding,
  );
  return deliverInstanceEmail(email, result, branding.attachments);
}

export async function sendUserActivatedEmail(toEmail: string, fullName: string): Promise<void> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const displayName = (fullName && fullName.trim()) || toEmail;
  const result = composeUserActivatedEmail(
    {
      displayName,
      loginUrl: `${getFrontendBaseUrl()}/login`,
    },
    branding,
  );
  await deliverInstanceEmailOrThrow(toEmail, result, branding.attachments);
}

export async function sendCustomerDeskMessageEmail(email: string, subject: string, message: string, deskName: string): Promise<boolean> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composeCustomerDeskMessageEmail({ subject, message, deskName }, branding);
  return deliverInstanceEmail(email, result, branding.attachments);
}

export async function sendPasswordResetEmail(email: string, token: string, tokenTTLHours: number, portalUrl?:string, returnState?:string): Promise<boolean> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composePasswordResetEmail(
    {
      resetUrl: portalUrl ? portalSignInUrl(portalUrl, `#reset-password.${token}${returnState?'.'+returnState:''}`) : `${getFrontendBaseUrl()}/reset-password/${token}`,
      expiryHours: tokenTTLHours,
    },
    branding,
  );
  return deliverInstanceEmail(email, result, branding.attachments);
}

export async function sendTestEmail(
  email: string,
  smtpConfig: {
    host: string;
    port: number;
    username: string;
    password: string;
    secure: boolean;
    fromEmail: string;
    fromName?: string;
  },
): Promise<{ success: boolean; message: string }> {
  try {
    const transporter = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.secure || false,
      auth: {
        user: smtpConfig.username,
        pass: smtpConfig.password,
      },
    });

    await transporter.verify();

    const brandingRow = await loadInstanceBrandingRow();
    const branding = buildEmailBranding(brandingRow, getFrontendBaseUrl());
    assertAtomicBranding(branding);
    const result = composeSmtpTestEmail(branding);

    const mailOptions: Record<string, unknown> = {
      from: smtpConfig.fromName ? `"${smtpConfig.fromName}" <${smtpConfig.fromEmail}>` : smtpConfig.fromEmail,
      to: email,
      subject: result.subject,
      text: result.text,
      html: result.html,
      attachments: nodemailerAttachments(branding.attachments),
    };

    const info = await transporter.sendMail(mailOptions as Parameters<typeof transporter.sendMail>[0]);
    console.log(`[EMAIL-TEST] Test email sent to ${email}: ${info?.messageId || 'unknown'}`);

    return {
      success: true,
      message: `Test email sent successfully to ${email}`,
    };
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    console.error(`[EMAIL-TEST] Failed to send test email to ${email}:`, error);

    let errorMessage = 'Failed to send test email';
    if (err.code === 'EAUTH') {
      errorMessage = 'Authentication failed. Please check your username and password.';
    } else if (err.code === 'ECONNECTION' || err.code === 'ETIMEDOUT') {
      errorMessage = 'Connection failed. Please check your SMTP host and port.';
    } else if (err.code === 'EHOSTUNREACH') {
      errorMessage = 'SMTP host is unreachable. Please check your host address.';
    } else if (err.message) {
      errorMessage = err.message;
    }

    return {
      success: false,
      message: errorMessage,
    };
  }
}

export async function sendAccessRequestConfirmation(email: string, fullName: string): Promise<void> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composeAccessRequestSubmittedEmail(
    {
      email,
      fullName,
      instanceUrl: getFrontendBaseUrl(),
    },
    branding,
  );
  await deliverInstanceEmailOrThrow(email, result, branding.attachments);
}

export async function sendAccessRequestNotification(
  adminEmail: string,
  requesterEmail: string,
  requesterName: string,
  reason: string,
): Promise<void> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composeAccessRequestAdminEmail(
    {
      requesterName,
      requesterEmail,
      reason,
    },
    branding,
  );
  await deliverInstanceEmailOrThrow(adminEmail, result, branding.attachments);
}

export async function sendAccessRequestDecision(
  email: string,
  fullName: string,
  decision: 'approved' | 'denied',
  notes?: string | null,
): Promise<void> {
  const row = await loadInstanceBrandingRow();
  const branding = buildEmailBranding(row, getFrontendBaseUrl());
  assertAtomicBranding(branding);
  const result = composeAccessRequestDecisionEmail(
    {
      email,
      fullName,
      decision,
      notes,
      instanceUrl: getFrontendBaseUrl(),
    },
    branding,
  );
  await deliverInstanceEmailOrThrow(email, result, branding.attachments);
}
