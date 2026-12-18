import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import type { PortalPolicy } from '@prisma/client';

export class RegistryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function invalid(message: string): never {
  throw new RegistryError(422, message);
}

export function text(value: unknown, field: string, max = 120): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    invalid('Invalid ' + field);
  }
  return value.trim();
}

export function hostname(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512 || /[\s\u0000-\u001f\u007f/:@\\%?#*\[\]]/u.test(value)) {
    invalid('Enter a hostname without a scheme, port or path');
  }
  const ascii = domainToASCII(value).toLowerCase().replace(/\.$/, '');
  const labels = ascii.split('.');
  if (ascii.length > 253 || isIP(ascii) || labels.length < 2 ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    invalid('Invalid hostname');
  }
  return ascii;
}

export function hostnameAllowed(host: string, policy: Pick<PortalPolicy,'reservedHosts'|'permittedSuffixes'>): boolean {
  const reserved = new Set(policy.reservedHosts);
  for (const env of ['FRONTEND_URL', 'PUBLIC_BASE_URL', 'JENKINS_URL', 'BACKEND_URL', 'API_BASE_URL', 'CORS_ORIGIN']) {
    const value = process.env[env];
    if (value) {
      for (const url of value.split(',')) {
        try { reserved.add(new URL(url.trim()).hostname.toLowerCase().replace(/\.$/, '')); } catch { /* Ignore non-URL origins. */ }
      }
    }
  }
  return !reserved.has(host) && (!policy.permittedSuffixes.length ||
    policy.permittedSuffixes.some(s => host === s || host.endsWith('.' + s)));
}

export function body(value: unknown, keys: string[]): Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) invalid('Unknown or invalid request field');
  return value as Record<string, unknown>;
}

export function revision(header: string | undefined, current: number) {
  if (!header) throw new RegistryError(428, 'Supply If-Match with the current revision');
  if (header !== String(current) && header !== '"' + current + '"') {
    throw new RegistryError(409, 'Revision changed. Refresh and retry.');
  }
}

export function flag(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') invalid('Invalid ' + field);
  return value;
}
