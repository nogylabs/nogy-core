import { smtpDeliveryEnabled } from '../../platform/email/smtp-env.js';
import prisma from '../../platform/persistence/prisma.js';

/** NG-116 Ph4 (Q4.1 C): only active email delivery allows self-registration. */
export function isSmtpDeliveryActive(settings: { smtpEnabled: boolean } | null | undefined): boolean {
  return smtpDeliveryEnabled(settings?.smtpEnabled);
}

export const SELF_REG_REQUIRES_SMTP_MESSAGE =
  'Self-registration requires active email delivery (SMTP). Configure SMTP and enable email delivery under Notifications settings.';

export async function disableSelfRegistration(): Promise<void> {
  await prisma.instanceSettings.update({
    where: { id: 'INSTANCE' },
    data: { userSelfRegistrationEnabled: false, customerSelfRegistrationEnabled: false },
  });
}
