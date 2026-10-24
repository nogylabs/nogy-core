export interface SmtpEnvConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string | null;
  replyToEmail: string | null;
}

function flagOff(value: string | undefined): boolean {
  const flag = (value ?? '').trim().toLowerCase();
  return flag === 'false' || flag === '0' || flag === 'off';
}

/** Complete Docker/env SMTP block. Incomplete or explicitly disabled returns null. Password is never logged by callers. */
export function smtpConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpEnvConfig | null {
  if (flagOff(env.NOGIRA_SMTP_ENABLED)) return null;

  const host = (env.NOGIRA_SMTP_HOST ?? '').trim();
  const port = Number((env.NOGIRA_SMTP_PORT ?? '').trim());
  const username = (env.NOGIRA_SMTP_USERNAME ?? env.NOGIRA_SMTP_USER ?? '').trim();
  const password = env.NOGIRA_SMTP_PASSWORD ?? env.SMTP_PASS ?? '';
  if (!host || !Number.isInteger(port) || port <= 0 || !username || !password) return null;

  const secureFlag = (env.NOGIRA_SMTP_SECURE ?? '').trim().toLowerCase();
  const secure = secureFlag === 'true' || secureFlag === '1' || port === 465;
  const fromEmail = (env.NOGIRA_SMTP_FROM_EMAIL ?? '').trim() || username;
  const fromName = (env.NOGIRA_SMTP_FROM_NAME ?? '').trim() || null;
  const replyToEmail = (env.NOGIRA_SMTP_REPLY_TO ?? '').trim() || fromEmail;

  return {
    host,
    port,
    secure,
    username,
    password,
    fromEmail,
    fromName,
    replyToEmail,
  };
}

/** True when host, username, and password are all blank. A saved value on any of the three blocks env override. */
export function instanceSmtpCredentialsEmpty(
  row: {
    smtpHost?: string | null;
    smtpUsername?: string | null;
    smtpPassword?: string | null;
  } | null,
): boolean {
  if (!row) return false;
  return !row.smtpHost?.trim() && !row.smtpUsername?.trim() && !row.smtpPassword?.trim();
}
