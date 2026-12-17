import { envNogy, envNogyOrEmpty } from '../env/nogy-env.js';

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
  if (isManagedSmtp(env)) return managedSmtp(env);
  if (flagOff(envNogy(env, 'SMTP_ENABLED'))) return null;

  const host = envNogyOrEmpty(env, 'SMTP_HOST').trim();
  const port = Number(envNogyOrEmpty(env, 'SMTP_PORT').trim());
  const username = (envNogy(env, 'SMTP_USERNAME') ?? envNogy(env, 'SMTP_USER') ?? '').trim();
  const password = envNogy(env, 'SMTP_PASSWORD') ?? env.SMTP_PASS ?? '';
  if (!host || !Number.isInteger(port) || port <= 0 || !username || !password) return null;

  const secureFlag = envNogyOrEmpty(env, 'SMTP_SECURE').trim().toLowerCase();
  const secure = secureFlag === 'true' || secureFlag === '1' || port === 465;
  const fromEmail = envNogyOrEmpty(env, 'SMTP_FROM_EMAIL').trim() || username;
  const fromName = envNogyOrEmpty(env, 'SMTP_FROM_NAME').trim() || null;
  const replyToEmail = envNogyOrEmpty(env, 'SMTP_REPLY_TO').trim() || fromEmail;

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

/** A managed tenant must never fall back to saved or legacy transport settings. */
export function isManagedSmtp(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NOGY_SMTP_MANAGED === 'true';
}

export function managedSmtp(env: NodeJS.ProcessEnv = process.env): SmtpEnvConfig | null {
  if (!isManagedSmtp(env) || env.NOGY_SMTP_ENABLED !== 'true') return null;
  const host = 'email-smtp.eu-west-2.amazonaws.com';
  const username = env.NOGY_SMTP_USERNAME;
  const password = env.NOGY_SMTP_PASSWORD;
  const fromEmail = env.NOGY_SMTP_FROM_EMAIL ?? '';
  const fromName = env.NOGY_SMTP_FROM_NAME ?? '';
  const label = fromEmail.split('@')[0];
  if (
    env.NOGY_SMTP_HOST !== host || env.NOGY_SMTP_PORT !== '2587' ||
    env.NOGY_SMTP_SECURE !== 'false' || !username?.trim() || !password?.trim() ||
    !/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]@nogy\.app$/.test(fromEmail) ||
    env.FRONTEND_URL !== 'https://' + label + '.nogy.app' ||
    !/^[A-Za-z0-9-]+ via NoGy$/.test(fromName)
  ) return null;
  return { host, username, password, port: 2587, secure: false, fromName, fromEmail, replyToEmail: null };
}

export function smtpDeliveryEnabled(saved?: boolean | null): boolean {
  return isManagedSmtp() ? Boolean(managedSmtp()) : Boolean(saved);
}

export function transportSecurity(env: NodeJS.ProcessEnv = process.env) {
  return isManagedSmtp(env)
    ? { requireTLS: true, tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const } }
    : {};
}
