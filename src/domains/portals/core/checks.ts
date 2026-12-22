import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as registry from './registry.js';
import { hostnameAllowed, RegistryError } from './validation.js';

const minute = 60_000;
const hour = 60 * minute;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const readyMarker = (hash: string) => digest('ready\n' + hash);

export async function rotate(wid: string, pid: string, did: string, actor: registry.Actor, match?: string) {
  const value = randomBytes(32).toString('base64url');
  let name = '';
  const portal = await registry.change(wid, pid, actor, match, 'PORTAL_DOMAIN_CHALLENGE', async (tx, p) => {
    const d = p.domains.find(d => d.id === did && !d.detachedAt && d.state !== 'DISABLED');
    if (!d) throw new RegistryError(404, 'Attached domain not found');
    const generation = d.challengeGeneration + 1;
    name = '_nogy-verification.' + d.hostnameAscii;
    const hash = digest([d.hostnameAscii, pid, generation, value].join('\n'));
    await tx.portalCheck.deleteMany({ where: { domainId: did } });
    await tx.portalDomain.update({ where: { id: did }, data: { challengeGeneration: generation, challengeHash: hash,
      challengeExpiresAt: new Date(Date.now() + 24 * hour), proofValidUntil: null, state: 'PENDING', lastRetryAt: null,
      routingState: 'PENDING', tlsState: 'PENDING', revision: { increment: 1 },
      checks: { create: { generation, kind: 'DNS' } } } });
    return {};
  });
  return { portal, txt: { name, value } };
}

export function retry(wid: string, pid: string, did: string, actor: registry.Actor, match?: string) {
  return registry.change(wid, pid, actor, match, 'PORTAL_DOMAIN_RETRY', async (tx, p) => {
    const d = p.domains.find(d => d.id === did && !d.detachedAt && d.state !== 'DISABLED');
    if (!d) throw new RegistryError(404, 'Attached domain not found');
    if (!d.checks.length) throw new RegistryError(409, 'Generate a DNS challenge first');
    const now = new Date();
    if (d.lastRetryAt && now.getTime() - d.lastRetryAt.getTime() < minute) throw new RegistryError(429, 'Retry in one minute');
    await tx.portalCheck.updateMany({ where: { domainId: did, generation: d.challengeGeneration,
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] }, data: { dueAt: now } });
    await tx.portalDomain.update({ where: { id: did }, data: { lastRetryAt: now } });
    return {};
  });
}

const pinned = () => (process.env.PORTAL_INGRESS_IPS ?? '').split(',').map(s => s.trim()).filter(Boolean);

export async function claim() {
  return registry.transaction(async (tx, policy) => {
    const addresses = pinned();
    if (!policy.enabled || !addresses.length) return [];
    const now = new Date();
    const due = await tx.portalCheck.findMany({ where: { dueAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      domain: { detachedAt: null, state: { not: 'DISABLED' }, challengeHash: { not: null },
        portal: { desiredEnabled: true, archivedAt: null, workspace: { lifecycleStatus: 'ACTIVE' } } } },
      include: { domain: true }, orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: 2 });
    const jobs = [];
    for (const c of due) {
      const d = c.domain;
      if (d.challengeGeneration !== c.generation || !d.challengeHash || !d.portalId || !hostnameAllowed(d.hostnameAscii, policy)
          || (c.kind === 'HTTPS' && (!d.proofValidUntil || d.proofValidUntil <= now || d.routingState !== 'READY'))) {
        await tx.portalCheck.update({ where: { id: c.id }, data: { dueAt: new Date(+now + minute) } });
        continue;
      }
      const leaseToken = randomUUID();
      await tx.portalCheck.update({ where: { id: c.id }, data: { leaseToken, leaseUntil: new Date(+now + minute) } });
      jobs.push({ id: c.id, kind: c.kind, hostname: d.hostnameAscii, portalId: d.portalId,
        generation: c.generation, leaseToken, hash: d.challengeHash, addresses, dnsTarget: policy.dnsTarget });
    }
    return jobs;
  });
}

export type Observation = 'OK' | 'TXT_MISSING' | 'ROUTING_MISMATCH' | 'HTTPS_PENDING' | 'TRANSIENT';
const outcomes = new Set<Observation>(['OK','TXT_MISSING','ROUTING_MISMATCH','HTTPS_PENDING','TRANSIENT']);
export async function complete(id: string, leaseToken: string, result: Observation) {
  if (!outcomes.has(result)) throw new RegistryError(422, 'Unknown observation');
  return registry.transaction(async (tx, policy) => {
    const c = await tx.portalCheck.findUnique({ where: { id }, include: { domain: { include: { portal: { include: { workspace: { select: { lifecycleStatus: true } } } } } } } });
    const now = new Date();
    if (!c || !c.leaseToken || c.leaseToken !== leaseToken || !c.leaseUntil || c.leaseUntil <= now) return;
    const d = c.domain;
    if (!policy.enabled || d.detachedAt || d.state === 'DISABLED' || d.challengeGeneration !== c.generation ||
        !hostnameAllowed(d.hostnameAscii, policy) || !d.portal?.desiredEnabled || d.portal.archivedAt ||
        d.portal.workspace.lifecycleStatus !== 'ACTIVE') return;
    const dns = c.kind === 'DNS';
    if ((dns && result === 'HTTPS_PENDING') || (!dns && (result === 'TXT_MISSING' || result === 'ROUTING_MISMATCH'))) {
      throw new RegistryError(422, 'Wrong observation for this check');
    }
    const expiredChallenge = dns && d.challengeExpiresAt && d.challengeExpiresAt <= now;
    const ok = result === 'OK' && !expiredChallenge;
    const attempts = ok ? 0 : c.attempts + 1;
    const delay = ok ? 6 * hour : [1, 5, 15, 60][Math.min(3, attempts - 1)] * minute * (1 + Math.random() * 0.12);
    const next = new Date(+now + delay);
    await tx.portalCheck.update({ where: { id }, data: { leaseToken: null, leaseUntil: null, dueAt: next, attempts,
      lastError: expiredChallenge ? 'CHALLENGE_EXPIRED' : ok ? null : result } });
    if (dns && ok) {
      await tx.portalDomain.update({ where: { id: d.id }, data: { state: 'VERIFIED', routingState: 'READY', checkedAt: now,
        challengeExpiresAt: null, proofValidUntil: new Date(+now + Math.min(86400, policy.proofTtlSeconds) * 1000) } });
      await tx.portalCheck.upsert({ where: { domainId_generation_kind: { domainId: d.id, generation: c.generation, kind: 'HTTPS' } },
        create: { domainId: d.id, generation: c.generation, kind: 'HTTPS' }, update: {} });
    } else if (dns && (result !== 'TRANSIENT' || !d.proofValidUntil || d.proofValidUntil <= now)) {
      await tx.portalDomain.update({ where: { id: d.id }, data: { state: 'SUSPENDED', routingState: 'PENDING', tlsState: 'PENDING', proofValidUntil: null, checkedAt: now } });
    } else if (!dns && d.proofValidUntil && d.proofValidUntil > now && d.routingState === 'READY') {
      await tx.portalDomain.update({ where: { id: d.id }, data: { tlsState: ok ? 'READY' : 'PENDING', checkedAt: now } });
    } else {
      await tx.portalDomain.update({ where: { id: d.id }, data: { checkedAt: now } });
    }
  });
}
