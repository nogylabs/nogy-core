import prisma from '../../../platform/persistence/prisma.js';
import { resolvePortalHost } from './host-resolution.js';
import type { HostPortal } from './identity.js';

export const portalKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function installationOrigin() {
  const value = process.env.PORTAL_PATH_ORIGIN || process.env.FRONTEND_URL;
  if (!value) return null;
  const url = new URL(value);
  const local = process.env.PORTAL_LOOPBACK_PREVIEWS === 'true' &&
    (url.hostname === 'localhost' || url.hostname.endsWith('.localhost'));
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  return url.origin;
}

// Resolve the current policy and domain attachment together for every public request.
// A configured domain must pass normal verification. Never fall through to path
// access when a domain is pending, suspended or has lost its proof.
export async function resolveAddress(key: string): Promise<HostPortal | null> {
  if (key.length > 80 || !portalKey.test(key)) return null;
  type Row = Pick<HostPortal,'id'|'workspaceId'|'type'|'mode'|'name'|'branding'> &
    { domain: string | null; attached: boolean };
  const [site] = await prisma.$queryRaw<Row[]>`
    SELECT p.id, p."workspaceId", p.type, CASE WHEN p.type='DOCUMENTATION' THEN
      CASE WHEN p."portalAccess"='PUBLIC' THEN 'PUBLIC'::"PortalMode" ELSE 'RESTRICTED'::"PortalMode" END
      ELSE p.mode END AS mode, p.name, p.branding,
           d."hostnameAscii" AS domain,
           EXISTS(SELECT 1 FROM "PortalDomain" a WHERE a."portalId" = p.id
                  AND a."detachedAt" IS NULL) AS attached
      FROM "WorkspacePortal" p
      JOIN "Workspace" w ON w.id = p."workspaceId" AND w."lifecycleStatus" = 'ACTIVE'
      JOIN "PortalPolicy" i ON i.id = 'INSTANCE' AND i.enabled
      LEFT JOIN "PortalDomain" d ON d."portalId" = p.id AND d."primary" AND d."detachedAt" IS NULL
     WHERE p."publicKey" = ${key} AND p."archivedAt" IS NULL AND p."desiredEnabled" `;
  if (!site) return null;
  if (site.attached) {
    const verified = site.domain && await resolvePortalHost(site.domain, 'serve');
    return verified && verified.id === site.id ? verified : null;
  }
  const origin = installationOrigin();
  if (!origin) return null;
  const basePath = '/portals/' + key;
  // A session's audience contains both the trusted installation origin and key.
  return { ...site, basePath, primaryHost: origin + basePath, preview: false, challengeHash: null };
}

export function resolveDeliveryAddress(address: string) {
  const origin = installationOrigin();
  const prefix = origin && origin + '/portals/';
  if (prefix && address.startsWith(prefix)) return resolveAddress(address.slice(prefix.length));
  return resolvePortalHost(address, 'serve');
}

export async function formerDirectorySlug(directory: 'DOCUMENTATION' | 'SERVICE_DESK', slug: string) {
  if (!portalKey.test(slug)) return null;
  const reserved = await prisma.portalSlugReservation.findUnique({
    where: { directory_normalizedSlug: { directory, normalizedSlug: slug } },
  });
  if (!reserved?.portalId) return null;
  const current = await prisma.workspacePortal.findUnique({
    where: { id: reserved.portalId },
    select: { slug: true, type: true, archivedAt: true },
  });
  if (!current || current.archivedAt || current.type !== directory || current.slug === slug) return null;
  return current.slug;
}

export async function formerAddress(key:string, route:string) {
  if(!portalKey.test(key)) return null;
  const old = await prisma.portalKeyReservation.findUnique({where:{publicKey:key}});
  if(!old?.portalId) return null;
  const current = await prisma.workspacePortal.findUnique({where:{id:old.portalId},select:{publicKey:true,type:true}});
  if(!current?.publicKey || current.publicKey===key) return null;
  const safe = current.type==='DOCUMENTATION' ? /^\/docs\/[a-z0-9-]+$/ :
    /^\/o\/[a-zA-Z0-9_-]+(?:\/(?:requests(?:\/[a-zA-Z0-9_-]+)?|help\/[a-zA-Z0-9_-]+))?$/;
  if(route!=='/' && !safe.test(route)) return null;
  const target = await resolveAddress(current.publicKey);
  return target?.id===old.portalId ? '/portals/'+current.publicKey+route : null;
}
