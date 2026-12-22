import { installationOrigin, portalKey } from './path-resolution.js';
import { Prisma, type PortalPolicy } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { RegistryError, body, flag, hostname, hostnameAllowed, invalid, revision, text } from './validation.js';
import {
  assertPortalSlug,
  claimDirectorySlug,
  eligiblePortalType,
  lockSlugReservations,
  provisionWorkspacePortal,
  rememberDirectorySlug,
} from './provision.js';

type Tx = Prisma.TransactionClient;
export type Actor = { userId: string; globalRole?: string };
export const policyId = 'INSTANCE';
const domainSelect = {
  challengeGeneration: true, challengeExpiresAt: true, lastRetryAt: true,
  checks: { select: { kind: true, dueAt: true, lastError: true, attempts: true } },
  id: true, hostnameAscii: true, primary: true, state: true, routingState: true, tlsState: true,
  proofValidUntil: true, checkedAt: true, revision: true, detachedAt: true,
} as const;
const details = { domains: { select: domainSelect, orderBy: { hostnameAscii: 'asc' as const } } };
type Detail = Prisma.WorkspacePortalGetPayload<{ include: typeof details }>;

function present(p: Detail, policy: PortalPolicy) {
  const primary = p.domains.find(d => d.primary && !d.detachedAt);
  const pathReady = Boolean(p.slug && installationOrigin());
  const servingReady = Boolean(policy.enabled && !p.archivedAt && p.desiredEnabled && (pathReady || (primary &&
    hostnameAllowed(primary.hostnameAscii, policy) && primary.state === 'VERIFIED' &&
    primary.proofValidUntil && primary.proofValidUntil > new Date() &&
    primary.routingState === 'READY' && primary.tlsState === 'READY')));
  return { ...p, servingReady, localPreviewAvailable: process.env.PORTAL_LOOPBACK_PREVIEWS === 'true',
    localPortalHostSuffix: process.env.NOGY_PORTAL_HOST_SUFFIX || '',
    localGatewayPort: Number(process.env.NOGY_LOCAL_GATEWAY_PORT || 8080), dnsTarget: policy.dnsTarget, installationEnabled: policy.enabled,
    allowedActions: p.archivedAt ? [] : ['edit', 'attach', 'archive'],
    domains: p.domains.map(d => ({ ...d, allowedActions: d.detachedAt ? [] : d.state === 'DISABLED' ? ['detach'] :
      ['challenge', ...(d.checks.length ? ['retry'] : []), ...(d.primary ? [] : ['primary']), 'disable', 'detach'] })) };
}

async function withDeskAccess<T extends { id: string; type: string }>(portal: T, workspaceId: string) {
  const { deskPortalAccess } = await import('./customer-entitlements.js');
  const access = await deskPortalAccess(portal.id);
  if (!access) return { ...portal, workspaceId };
  // Keep portalAccess from the row already loaded. A second read can lag an open transaction.
  return {
    ...portal,
    organisationScope: access.organisationScope,
    organisations: access.organisations,
    organisationCount: access.organisationCount,
    workspaceId,
  };
}

// Policy and quota decisions serialize across workspace boundaries, including global hostname claims.
export function transaction<T>(fn: (tx: Tx, policy: PortalPolicy) => Promise<T>,serial=false) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id = 'INSTANCE' FOR UPDATE`;
    return fn(tx, await tx.portalPolicy.findUniqueOrThrow({ where: { id: policyId } }));
  },serial?{isolationLevel:'Serializable',timeout:10000}:{});
}

async function audit(tx: Tx, actor: Actor, targetType: string, targetId: string, action: string, before: unknown, after: unknown) {
  await tx.auditLog.create({ data: { actorId: actor.userId, action, targetType, targetId,
    data: JSON.parse(JSON.stringify({ before, after })) } });
}

export async function policyPatch(actor: Actor, match: string | undefined, raw: unknown) {
  const fields = body(raw, ['enabled','dnsTarget','permittedSuffixes','reservedHosts','approvedHostnames','maxPortals','maxDomains','proofTtlSeconds','ingressMode']);
  const data: Prisma.PortalPolicyUpdateInput = {};
  if ('enabled' in fields) data.enabled = flag(fields.enabled, 'enabled');
  if ('dnsTarget' in fields) data.dnsTarget = fields.dnsTarget === null ? null : hostname(fields.dnsTarget);
  if ('ingressMode' in fields) {
    if (fields.ingressMode !== 'EXTERNAL' && fields.ingressMode !== 'MANAGED_CADDY') invalid('Invalid ingressMode');
    data.ingressMode = fields.ingressMode;
  }
  for (const k of ['maxPortals','maxDomains','proofTtlSeconds'] as const) {
    if (!(k in fields)) continue;
    const n = fields[k];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > 2147483647) invalid('Invalid ' + k);
    data[k] = n;
  }
  for (const k of ['permittedSuffixes','reservedHosts','approvedHostnames'] as const) {
    if (!(k in fields)) continue;
    const list = fields[k];
    if (!Array.isArray(list) || list.length > 512) invalid('Invalid ' + k);
    data[k] = [...new Set(list.map(hostname))];
  }
  return transaction(async (tx, prev) => {
    revision(match, prev.revision);
    const next = await tx.portalPolicy.update({ where: { id: policyId }, data: { ...data, revision: { increment: 1 } } });
    if (next.dnsTarget !== prev.dnsTarget || next.ingressMode !== prev.ingressMode || (!next.enabled && prev.enabled)) {
      // A lease describes the ingress at claim time. Require fresh observations after a move.
      await tx.portalCheck.updateMany({ data: { leaseToken: null, leaseUntil: null, dueAt: new Date() } });
      await tx.portalDomain.updateMany({ where: { detachedAt: null, state: { not: 'DISABLED' } },
        data: { proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING', state: 'PENDING' } });
    }
    await audit(tx, actor, 'PortalPolicy', policyId, 'PORTAL_POLICY_UPDATED', prev, next);
    return next;
  });
}

async function authorize(tx: Tx, wid: string, actor: Actor, write = false) {
  if (write) await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${wid} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${wid} FOR SHARE`;
  const w = await tx.workspace.findUnique({ where: { id: wid }, select: { ownerUserId: true, lifecycleStatus: true, slug: true, type: true, name: true, organisationScope: true } });
  if (!w) throw new RegistryError(404, 'Workspace not found');
  const actorUser = await tx.user.findUnique({ where: { id: actor.userId }, select: { globalRole: true } });
  const globalRole = actor.globalRole ?? actorUser?.globalRole;
  if (!isAdminOrSystemAdmin(globalRole) && w.ownerUserId !== actor.userId) {
    const member = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId: wid, userId: actor.userId } } });
    const canRead = member?.role === 'MEMBER' || member?.role === 'MANAGER';
    const canWrite = member?.role === 'MANAGER' && await tx.workspaceRolePermission.findFirst({
      where: { workspaceId: wid, role: 'MANAGER', enabled: true, permission: { code: 'CONFIGURE_WORKSPACE' } },
    });
    if (write ? !canWrite : !canRead) throw new RegistryError(403, write ? 'Workspace management access required' : 'Portal settings access required');
  }
  if (w.lifecycleStatus !== 'ACTIVE') throw new RegistryError(409, 'Workspace is archived');
  return w;
}

async function findPortal(tx: Tx, workspaceId: string, id: string) {
  const p = await tx.workspacePortal.findFirst({ where: { workspaceId, id }, include: details });
  if (!p) throw new RegistryError(404, 'Portal not found');
  return p;
}

export function availableDomains(wid: string, actor: Actor) {
  return prisma.$transaction(async tx => {
    await authorize(tx, wid, actor);
    const policy = await tx.portalPolicy.findUniqueOrThrow({where:{id:policyId}});
    const choices = policy.approvedHostnames.filter(host => hostnameAllowed(host,policy));
    const occupied = new Set((await tx.portalDomain.findMany({
      where:{hostnameAscii:{in:choices}},select:{hostnameAscii:true}
    })).map(d => d.hostnameAscii));
    return choices.filter(host=>!occupied.has(host)).sort();
  });
}

export function list(wid: string, actor: Actor) {
  return prisma.$transaction(async tx => {
    const workspace = await authorize(tx, wid, actor);
    const policy = await tx.portalPolicy.findUniqueOrThrow({ where: { id: policyId } });
    const rows = await tx.workspacePortal.findMany({ where: { workspaceId: wid, archivedAt: null }, include: details, orderBy: { slug: 'asc' } });
    const portals = [];
    for (const row of rows) portals.push(await withDeskAccess(present(row, policy), wid));
    return { workspaceKey: workspace.slug.toLowerCase(), workspaceType: workspace.type, portals };
  });
}

export function read(wid: string, id: string, actor: Actor) {
  return prisma.$transaction(async tx => {
    await authorize(tx, wid, actor);
    const policy = await tx.portalPolicy.findUniqueOrThrow({ where: { id: policyId } });
    return withDeskAccess(present(await findPortal(tx, wid, id), policy), wid);
  });
}

export function create(wid: string, actor: Actor, raw: unknown) {
  const fields = body(raw, ['name','slug','type']);
  const name = text(fields.name, 'name');
  const slug = text(fields.slug, 'slug', 80);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) invalid('Invalid slug');
  const type = fields.type;
  if (type !== 'DOCUMENTATION' && type !== 'SERVICE_DESK') invalid('Invalid type');
  assertPortalSlug(slug);
  return transaction(async (tx, policy) => {
    const workspace = await authorize(tx, wid, actor, true);
    if (!eligiblePortalType(workspace.type) || workspace.type !== type) {
      throw new RegistryError(409, 'This workspace uses one matching portal provisioned with the workspace.');
    }
    if (await tx.workspacePortal.findUnique({ where: { workspaceId: wid }, select: { id: true } })) {
      throw new RegistryError(409, 'This workspace already has a portal.');
    }
    const claimed = await claimDirectorySlug(tx, type, slug);
    const created = await tx.workspacePortal.create({ data: { workspaceId: wid, name, type, slug: claimed, mode: type === 'DOCUMENTATION' ? 'PUBLIC' : 'CUSTOMER', portalAccess: type === 'DOCUMENTATION' ? 'PUBLIC' : 'OPEN' } });
    await rememberDirectorySlug(tx, type, claimed, created.id, wid);
    const provisioned = await provisionWorkspacePortal(tx, { ...workspace, id: wid }, actor.userId);
    const p = await findPortal(tx, wid, (provisioned ?? created).id);
    await audit(tx, actor, 'WorkspacePortal', p.id, 'PORTAL_CREATED', null, p);
    return withDeskAccess(present(p, policy), wid);
  });
}

type Mutation = (tx: Tx, portal: Detail, policy: PortalPolicy) => Promise<Prisma.WorkspacePortalUpdateInput>;
export function change(wid: string, id: string, actor: Actor, match: string | undefined, action: string, mutate: Mutation,serial=false) {
  return transaction(async (tx, policy) => {
    await authorize(tx, wid, actor, true);
    await tx.$queryRaw`SELECT id FROM "WorkspacePortal" WHERE id = ${id} AND "workspaceId" = ${wid} FOR UPDATE`;
    const prev = await findPortal(tx, wid, id);
    revision(match, prev.revision);
    if (prev.archivedAt) throw new RegistryError(409, 'Portal is archived');
    const data = await mutate(tx, prev, policy);
    const next = await tx.workspacePortal.update({ where: { id }, data: { ...data, revision: { increment: 1 } }, include: details });
    await audit(tx, actor, 'WorkspacePortal', id, action, prev, next);
    return withDeskAccess(present(next, policy), wid);
  },serial);
}

export function patch(wid: string, id: string, actor: Actor, match: string | undefined, raw: unknown) {
  const f = body(raw, ['name','branding','desiredEnabled','mode','confirmPublic','archive','publicKey','slug','portalAccess','documentationDescription','supportDescription']);
  return change(wid, id, actor, match, 'PORTAL_UPDATED', async (tx, p) => {
    const data: Prisma.WorkspacePortalUpdateInput = {};
    for (const key of ['documentationDescription','supportDescription'] as const) {
      if (!(key in f)) continue;
      const value=f[key];
      if (typeof value !== 'string' || value.length>500 || (key==='supportDescription' && p.type!=='SERVICE_DESK')) invalid('Invalid directory description');
      data[key]=value.trim();
    }
    if ('slug' in f) {
      const slug = text(f.slug, 'slug', 80).toLowerCase();
      assertPortalSlug(slug);
      if (slug !== p.slug) {
        await lockSlugReservations(tx, p.type, [p.slug, slug]);
        await claimDirectorySlug(tx, p.type, slug, p.id);
        await rememberDirectorySlug(tx, p.type, p.slug, p.id, wid);
        await rememberDirectorySlug(tx, p.type, slug, p.id, wid);
        data.slug = slug;
      }
    }
    const needsKey = f.desiredEnabled === true && !p.publicKey && !p.domains.some(d=>!d.detachedAt);
    if ('publicKey' in f || needsKey) {
      const key = 'publicKey' in f ? text(f.publicKey,'public address',80).toLowerCase() :
        (await tx.workspace.findUniqueOrThrow({where:{id:wid},select:{slug:true}})).slug.toLowerCase();
      if(!portalKey.test(key)) invalid('Use letters, numbers and single hyphens for the public address');
      if (key !== p.publicKey) {
        const reserved = await tx.portalKeyReservation.findUnique({where:{publicKey:key}});
        if (reserved || await tx.workspace.findFirst({where:{id:{not:wid},slug:{equals:key,mode:'insensitive'}},select:{id:true}}) ||
          await tx.workspacePortal.findUnique({where:{publicKey:key},select:{id:true}}))
          throw new RegistryError(409,'This portal key is unavailable. Choose another key.');
        if (p.publicKey) await tx.portalKeyReservation.upsert({where:{publicKey:p.publicKey},
          create:{publicKey:p.publicKey,portalId:p.id,workspaceId:wid},update:{}});
        await tx.portalKeyReservation.create({data:{publicKey:key,portalId:p.id,workspaceId:wid}});
      }
      data.publicKey=key;
    }
    if ('name' in f) data.name = text(f.name, 'name');
    if ('branding' in f) {
      const brand = body(f.branding, ['accent', 'welcome', 'sections', 'version','colour']);
      if (typeof brand.accent !== 'string' || !['system','light','standard','custom','slate','blue','teal','violet'].includes(brand.accent)) invalid('Choose a portal accent');
      if (typeof brand.welcome !== 'string' || brand.welcome.length > 240) invalid('Welcome text can contain up to 240 characters');
      const allowed = p.type === 'DOCUMENTATION' ? ['welcome','articles'] : ['table','search','new','mine','help','report','welcome'];
      const sections = brand.sections ?? (p.branding as {sections?:string[]})?.sections ?? allowed;
      if (!Array.isArray(sections) || sections.some(s => !allowed.includes(s)) || new Set(sections).size !== sections.length)
        invalid('Choose each available homepage section at most once');
      if (brand.colour!==undefined && (typeof brand.colour!=='string'|| !/^#[\da-f]{6}$/i.test(brand.colour))) invalid('Choose a valid colour');
      if(p.type==='SERVICE_DESK' &&
        !['table','search','mine','new'].every(id=>sections.includes(id)))invalid('Keep all four required request modules.');
      data.branding = { ...(p.branding as Prisma.JsonObject), version:1, ...(typeof brand.colour==='string'?{colour:brand.colour}:{}), accent: brand.accent, welcome: brand.welcome.trim(), sections };
    }
    if ('desiredEnabled' in f) data.desiredEnabled = flag(f.desiredEnabled, 'desiredEnabled');
    if ('mode' in f) invalid('Use portalAccess to change access');
    if ('portalAccess' in f) {
      const access = f.portalAccess;
      if (access !== 'OPEN' && access !== 'RESTRICTED' && access !== 'PUBLIC') invalid('Invalid portal access');
      if (access === 'PUBLIC' && p.type !== 'DOCUMENTATION') invalid('Service desks require sign-in');
      if (p.type === 'DOCUMENTATION') {
        if (access === 'PUBLIC' && p.portalAccess !== 'PUBLIC' && f.confirmPublic !== true) invalid('Confirm public documentation');
        data.mode = access === 'PUBLIC' ? 'PUBLIC' : 'RESTRICTED';
      }
      data.portalAccess = access;
    }
    if ('archive' in f && flag(f.archive, 'archive')) {
      data.archivedAt = new Date();
      data.desiredEnabled = false;
      await tx.portalDomain.updateMany({
        where: { portalId: p.id, detachedAt: null },
        data: { primary: false, state: 'DISABLED', detachedAt: data.archivedAt,
          challengeHash: null, proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING',
          challengeGeneration: { increment: 1 }, revision: { increment: 1 } },
      });
    }
    return data;
  });
}

export function attach(wid: string, id: string, actor: Actor, match: string | undefined, raw: unknown) {
  const host = hostname(body(raw, ['hostname']).hostname);
  return change(wid, id, actor, match, 'PORTAL_DOMAIN_ATTACHED', async (tx, p, policy) => {
    if (!hostnameAllowed(host,policy) || !policy.approvedHostnames.includes(host) ||
        await tx.portalDomain.findFirst({where:{hostnameAscii:host},select:{id:true}}))
      throw new RegistryError(409,'This hostname is unavailable. Choose another hostname.');
    const live = p.domains.filter(d => !d.detachedAt);
    if (live.length >= policy.maxDomains) throw new RegistryError(409, 'Domain quota reached');
    await tx.portalDomain.create({ data: { portalId: p.id, hostnameAscii: host, primary: live.length === 0 } });
    return {};
  });
}

export function domainChange(wid: string, id: string, did: string, actor: Actor, match: string | undefined, action: string, raw: unknown) {
  const f = body(raw ?? {}, ['confirm']);
  return change(wid, id, actor, match, 'PORTAL_DOMAIN_' + action.toUpperCase(), async (tx, p) => {
    const d = p.domains.find(d => d.id === did && !d.detachedAt);
    if (!d) throw new RegistryError(404, 'Attached domain not found');
    if (action === 'primary') {
      if (d.state === 'DISABLED') invalid('Domain is disabled');
      await tx.portalDomain.updateMany({ where: { portalId: p.id, primary: true }, data: { primary: false, revision: { increment: 1 } } });
      await tx.portalDomain.update({ where: { id: did }, data: { primary: true, revision: { increment: 1 } } });
    } else {
      if (action === 'detach' && f.confirm !== true) invalid('Confirm domain detachment');
      const detach = action === 'detach';
      await tx.portalDomain.update({ where: { id: did }, data: { state: 'DISABLED', challengeHash: null,
        challengeGeneration: { increment: 1 }, proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING',
        ...(detach ? { detachedAt: new Date(), primary: false } : {}), revision: { increment: 1 } } });
    }
    return {};
  });
}

export function release(did: string, actor: Actor, match: string | undefined, raw: unknown) {
  if (body(raw, ['confirm']).confirm !== true) invalid('Confirm release of this reservation');
  return transaction(async tx => {
    const d = await tx.portalDomain.findUnique({ where: { id: did }, select: { ...domainSelect, portalId: true } });
    if (!d) throw new RegistryError(404, 'Reservation not found');
    revision(match, d.revision);
    if (d.portalId && !d.detachedAt) throw new RegistryError(409, 'Detach this domain before release');
    await tx.portalDomain.delete({ where: { id: did } });
    await audit(tx, actor, 'PortalDomain', did, 'DOMAIN_RESERVATION_RELEASED', d, null);
  });
}
