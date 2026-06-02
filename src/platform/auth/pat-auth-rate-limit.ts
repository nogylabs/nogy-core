import { PAT_FAILED_AUTH_LIMIT, PAT_FAILED_AUTH_WINDOW_MS } from './personal-access-token.constants.js';

type WindowEntry = { count: number; windowStart: number };

const failuresByIp = new Map<string, WindowEntry>();

export function getClientIp(req: { ip?: string; headers?: Record<string, string | string[] | undefined> }): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.ip || 'unknown';
}

export function isPatAuthRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = failuresByIp.get(ip);
  if (!entry) return false;
  if (now - entry.windowStart > PAT_FAILED_AUTH_WINDOW_MS) {
    failuresByIp.delete(ip);
    return false;
  }
  return entry.count >= PAT_FAILED_AUTH_LIMIT;
}

export function recordPatAuthFailure(ip: string): void {
  const now = Date.now();
  const entry = failuresByIp.get(ip);
  if (!entry || now - entry.windowStart > PAT_FAILED_AUTH_WINDOW_MS) {
    failuresByIp.set(ip, { count: 1, windowStart: now });
    return;
  }
  entry.count += 1;
}

export function clearPatAuthFailures(ip: string): void {
  failuresByIp.delete(ip);
}
