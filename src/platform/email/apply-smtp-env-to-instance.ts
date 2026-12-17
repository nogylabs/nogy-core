import prisma from '../persistence/prisma.js';
import { isManagedSmtp, instanceSmtpCredentialsEmpty, smtpConfigFromEnv } from './smtp-env.js';

export type SmtpEnvApplyResult = 'applied' | 'skipped-saved' | 'skipped-env' | 'skipped-no-row';

/**
 * On core startup, copy a complete Docker SMTP block into InstanceSettings
 * when stored host, username, and password are all blank, and turn delivery on.
 */
export async function applySmtpEnvToInstanceIfEmpty(): Promise<SmtpEnvApplyResult> {
  if (isManagedSmtp()) return 'skipped-env';
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: {
      smtpHost: true,
      smtpUsername: true,
      smtpPassword: true,
    },
  });
  if (!row) return 'skipped-no-row';
  if (!instanceSmtpCredentialsEmpty(row)) return 'skipped-saved';

  const fromEnv = smtpConfigFromEnv();
  if (!fromEnv) return 'skipped-env';

  await prisma.instanceSettings.update({
    where: { id: 'INSTANCE' },
    data: {
      smtpEnabled: true,
      smtpHost: fromEnv.host,
      smtpPort: fromEnv.port,
      smtpUsername: fromEnv.username,
      smtpPassword: fromEnv.password,
      smtpSecure: fromEnv.secure,
      fromEmail: fromEnv.fromEmail,
      fromName: fromEnv.fromName,
      replyToEmail: fromEnv.replyToEmail,
      smtpUpdatedAt: new Date(),
    },
  });

  console.log(
    `[smtp] applied Docker SMTP to InstanceSettings host=${fromEnv.host} user=${fromEnv.username} port=${fromEnv.port}`,
  );
  return 'applied';
}
