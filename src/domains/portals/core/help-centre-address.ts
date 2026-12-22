import { AsyncLocalStorage } from 'node:async_hooks';
import { installationOrigin } from './path-resolution.js';
import { hostname, hostnameAllowed } from './validation.js';
import type { PortalPolicy } from '@prisma/client';

export type HelpAddress = { origin: string; prefix: '/help' | '' };
// Authentication and mail links for one request must use the same validated address,
// even if an administrator changes the selection while the request is in flight.
export const requestAddress = new AsyncLocalStorage<HelpAddress>();

export function helpAddress(policy: Pick<PortalPolicy, 'helpCentre' | 'enabled' | 'reservedHosts'>) {
  const origin = installationOrigin();
  const staff = origin && new URL(origin).hostname;
  const localPreview = Boolean(staff && (staff === 'localhost' || staff.endsWith('.localhost')));
  const customDomainEnabled = !localPreview && process.env.HELP_CENTRE_CUSTOM_DOMAIN_ENABLED === 'true';
  const saved = policy.helpCentre;
  const customDomain = saved && typeof saved === 'object' && !Array.isArray(saved) &&
    typeof saved.customDomain === 'string' ? saved.customDomain : null;
  let allowedCustomDomain: string | null = null;
  if (customDomainEnabled && origin && process.env.HELP_CENTRE_HOST) {
    try {
      const host = hostname(process.env.HELP_CENTRE_HOST.trim());
      if (host !== staff && !host.endsWith('.localhost') &&
          hostnameAllowed(host, { reservedHosts: policy.reservedHosts, permittedSuffixes: [] })) {
        allowedCustomDomain = host;
      }
    } catch { /* Invalid operator input leaves the installation on /help. */ }
  }
  const active = Boolean(policy.enabled && allowedCustomDomain && customDomain === allowedCustomDomain);
  const address: HelpAddress | null = !origin ? null : active
    ? { origin: 'https://' + allowedCustomDomain, prefix: '' }
    : { origin, prefix: '/help' };
  return {
    address, customDomain, allowedCustomDomain, localPreview, customDomainEnabled,
    helpCentreUrl: active ? address!.origin + '/' : (origin ?? '') + '/help',
  };
}
