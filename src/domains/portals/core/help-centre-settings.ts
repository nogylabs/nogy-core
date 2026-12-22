import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { publicBrand } from './portal-brand.js';
import { helpCentreHasLogo } from './help-centre-brand.js';
import { policyId, transaction, type Actor } from './registry.js';
import { helpAddress } from './help-centre-address.js';
import { body, flag, hostname, hostnameAllowed, invalid, revision } from './validation.js';

const accents = ['system', 'light', 'standard', 'custom', 'slate', 'blue', 'teal', 'violet'];
const documentationModules = ['welcome', 'articles'];
const supportModules = ['table', 'search', 'new', 'mine', 'help', 'report'];
const requiredSupport = ['table', 'search', 'new', 'mine'];

export type HelpCentreDocument = {
  version: 1;
  logoMode: 'inherit' | 'custom';
  accent: string;
  colour: string;
  welcome: string;
  documentationDescription: string;
  supportDescription: string;
  documentationModules: string[];
  supportModules: string[];
  documentationEnabled: boolean;
  supportEnabled: boolean;
};

export function defaultHelpCentre(): HelpCentreDocument {
  return {
    version: 1,
    logoMode: 'inherit',
    accent: 'system',
    colour: '#175cd3',
    welcome: '',
    documentationDescription: 'Explore guides, step-by-step instructions and answers to frequently asked questions.',
    supportDescription: 'Submit a request, report an issue or check the progress of your existing requests.',
    documentationModules: [...documentationModules],
    supportModules: [...supportModules],
    documentationEnabled: true,
    supportEnabled: true,
  };
}

function asObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function uniqueAllowed(values: unknown, allowed: string[], field: string) {
  if (!Array.isArray(values) || values.some((value) => typeof value !== 'string' || !allowed.includes(value))) {
    invalid('Invalid ' + field);
  }
  return [...new Set(values as string[])];
}

export function normalizeHelpCentre(raw: unknown): HelpCentreDocument {
  const source = { ...defaultHelpCentre(), ...asObject(raw) };
  const accent = typeof source.accent === 'string' && accents.includes(source.accent) ? source.accent : 'system';
  const colour = typeof source.colour === 'string' && /^#[\da-f]{6}$/i.test(source.colour) ? source.colour : '#175cd3';
  const welcome = typeof source.welcome === 'string' ? source.welcome.slice(0, 240) : '';
  const docs = Array.isArray(source.documentationModules)
    ? uniqueAllowed(source.documentationModules, documentationModules, 'documentation modules')
    : [...documentationModules];
  const support = Array.isArray(source.supportModules)
    ? uniqueAllowed(source.supportModules, supportModules, 'support modules')
    : [...supportModules];
  for (const id of requiredSupport) if (!support.includes(id)) support.push(id);
  return {
    version: 1,
    logoMode: source.logoMode === 'custom' ? 'custom' : 'inherit',
    accent,
    colour,
    welcome,
    documentationDescription: String(source.documentationDescription || defaultHelpCentre().documentationDescription).slice(0,240),
    supportDescription: String(source.supportDescription || defaultHelpCentre().supportDescription).slice(0,240),
    documentationModules: docs.length ? docs : [...documentationModules],
    supportModules: support,
    documentationEnabled: source.documentationEnabled !== false,
    supportEnabled: source.supportEnabled !== false,
  };
}

function parseHelpCentrePatch(raw: unknown, current: HelpCentreDocument): HelpCentreDocument {
  const fields = body(raw, [
    'version', 'logoMode', 'accent', 'colour', 'welcome', 'documentationDescription', 'supportDescription', 'documentationModules', 'supportModules',
    'documentationEnabled', 'supportEnabled',
  ]);
  if ('version' in fields && fields.version !== 1) invalid('Unsupported Help Centre settings version');
  const next = { ...current };
  if ('logoMode' in fields) {
    if (fields.logoMode !== 'inherit' && fields.logoMode !== 'custom') invalid('Choose inherit or a custom Help Centre logo');
    next.logoMode = fields.logoMode;
  }
  if ('accent' in fields) {
    if (typeof fields.accent !== 'string' || !accents.includes(fields.accent)) invalid('Choose a Help Centre accent');
    next.accent = fields.accent;
  }
  if ('colour' in fields) {
    if (typeof fields.colour !== 'string' || !/^#[\da-f]{6}$/i.test(fields.colour)) invalid('Choose a valid colour');
    next.colour = fields.colour;
  }
  for (const key of ['documentationDescription','supportDescription'] as const) {
    const value = fields[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.length > 240) invalid('Use up to 240 characters per description');
    next[key] = value.trim() || defaultHelpCentre()[key];
  }
  if ('welcome' in fields) {
    if (typeof fields.welcome !== 'string' || fields.welcome.length > 240) invalid('Welcome text can contain up to 240 characters');
    next.welcome = fields.welcome.trim();
  }
  if ('documentationModules' in fields) next.documentationModules = uniqueAllowed(fields.documentationModules, documentationModules, 'documentation modules');
  if ('supportModules' in fields) {
    next.supportModules = uniqueAllowed(fields.supportModules, supportModules, 'support modules');
    for (const id of requiredSupport) if (!next.supportModules.includes(id)) invalid('Required support modules must stay visible');
  }
  if ('documentationEnabled' in fields) next.documentationEnabled = flag(fields.documentationEnabled, 'documentationEnabled');
  if ('supportEnabled' in fields) next.supportEnabled = flag(fields.supportEnabled, 'supportEnabled');
  return next;
}

function parseCustomDomain(value: unknown, address: ReturnType<typeof helpAddress>, reservedHosts: string[]) {
  if (value === null || (typeof value === 'string' && !value.trim())) return null;
  const host = hostname(typeof value === 'string' ? value.trim() : value);
  if (host.endsWith('.localhost') || !hostnameAllowed(host, { reservedHosts, permittedSuffixes: [] })) {
    invalid('This hostname is reserved. Choose a different hostname.');
  }
  if (!address.localPreview && host !== address.allowedCustomDomain) {
    invalid(address.allowedCustomDomain
      ? 'The permitted hostname is ' + address.allowedCustomDomain
      : 'No public hostname is configured for this installation.');
  }
  return host;
}

export async function readHelpCentre() {
  const policy = await prisma.portalPolicy.findUniqueOrThrow({ where: { id: policyId } });
  const { address: _address, ...domainSettings } = helpAddress(policy);
  const settings = normalizeHelpCentre(policy.helpCentre);
  const hasLogo = settings.logoMode === 'custom' && await helpCentreHasLogo();
  const inherited = await publicBrand({ accent: 'system' });
  const instance = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { logoData: true, applicationName: true },
  });
  return {
    ...domainSettings,
    revision: policy.revision,
    enabled: policy.enabled,
    ingressMode: policy.ingressMode,
    dnsTarget: policy.dnsTarget,
    permittedSuffixes: policy.permittedSuffixes,
    reservedHosts: policy.reservedHosts,
    approvedHostnames: policy.approvedHostnames,
    maxPortals: policy.maxPortals,
    maxDomains: policy.maxDomains,
    proofTtlSeconds: policy.proofTtlSeconds,
    settings,
    preview: {
      welcome: settings.welcome,
      documentationDescription: settings.documentationDescription,
      supportDescription: settings.supportDescription,
      accent: settings.accent === 'system' ? inherited.accent : settings.accent,
      colour: settings.accent === 'custom' ? settings.colour : settings.accent === 'system' ? inherited.colour : undefined,
      documentationModules: settings.documentationEnabled ? settings.documentationModules : [],
      supportModules: settings.supportEnabled ? settings.supportModules : [],
      documentationEnabled: settings.documentationEnabled,
      supportEnabled: settings.supportEnabled,
      hasLogo,
      inheritedLogo: Boolean(instance?.logoData),
      applicationName: instance?.applicationName || 'NoGy',
    },
  };
}

export async function patchHelpCentre(actor: Actor, match: string | undefined, raw: unknown) {
  const fields = body(raw, [
    'enabled', 'dnsTarget', 'permittedSuffixes', 'reservedHosts', 'approvedHostnames',
    'maxPortals', 'maxDomains', 'proofTtlSeconds', 'ingressMode', 'settings', 'customDomain',
  ]);
  const data: Prisma.PortalPolicyUpdateInput = {};
  if ('enabled' in fields) data.enabled = flag(fields.enabled, 'enabled');
  if ('dnsTarget' in fields) data.dnsTarget = fields.dnsTarget === null ? null : hostname(fields.dnsTarget);
  if ('ingressMode' in fields) {
    if (fields.ingressMode !== 'EXTERNAL' && fields.ingressMode !== 'MANAGED_CADDY') invalid('Invalid ingressMode');
    data.ingressMode = fields.ingressMode;
  }
  for (const key of ['maxPortals', 'maxDomains', 'proofTtlSeconds'] as const) {
    if (!(key in fields)) continue;
    const value = fields[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 2147483647) invalid('Invalid ' + key);
    data[key] = value;
  }
  for (const key of ['permittedSuffixes', 'reservedHosts', 'approvedHostnames'] as const) {
    if (!(key in fields)) continue;
    const list = fields[key];
    if (!Array.isArray(list) || list.length > 512) invalid('Invalid ' + key);
    data[key] = [...new Set(list.map(hostname))];
  }
  return transaction(async (tx, prev) => {
    revision(match, prev.revision);
    const address = helpAddress(prev);
    if ('customDomain' in fields && !address.localPreview && !address.customDomainEnabled) {
      invalid('Custom domains are disabled on this installation.');
    }
    const customDomain = 'customDomain' in fields
      ? parseCustomDomain(fields.customDomain, address, prev.reservedHosts)
      : address.customDomain;
    const current = normalizeHelpCentre(prev.helpCentre);
    const settings = 'settings' in fields ? parseHelpCentrePatch(fields.settings, current) : current;
    if (settings.logoMode === 'custom' && !(await tx.storedFileLink.count({
      where: { ownerType: 'HELP_CENTRE', ownerId: policyId, kind: 'LOGO', isPrimary: true, file: { deletedAt: null } },
    }))) {
      settings.logoMode = 'inherit';
    }
    const next = await tx.portalPolicy.update({
      where: { id: policyId },
      data: { ...data, helpCentre: { ...settings, customDomain }, revision: { increment: 1 } },
    });
    if (next.dnsTarget !== prev.dnsTarget || next.ingressMode !== prev.ingressMode || (!next.enabled && prev.enabled)) {
      await tx.portalCheck.updateMany({ data: { leaseToken: null, leaseUntil: null, dueAt: new Date() } });
      await tx.portalDomain.updateMany({
        where: { detachedAt: null, state: { not: 'DISABLED' } },
        data: { proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING', state: 'PENDING' },
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.userId,
        action: 'HELP_CENTRE_UPDATED',
        targetType: 'PortalPolicy',
        targetId: policyId,
        data: JSON.parse(JSON.stringify({ before: prev, after: next })),
      },
    });
    return next;
  });
}
