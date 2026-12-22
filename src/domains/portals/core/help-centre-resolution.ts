import prisma from '../../../platform/persistence/prisma.js';
import { resolvePortalHost } from './host-resolution.js';
import { helpAddress, type HelpAddress } from './help-centre-address.js';
import { portalKey, formerDirectorySlug } from './path-resolution.js';
import { normalizeHelpCentre } from './help-centre-settings.js';
import type { HostPortal } from './identity.js';

export type HelpDirectory = 'DOCUMENTATION' | 'SERVICE_DESK';

export async function helpCentreAvailability() {
  const policy = await prisma.portalPolicy.findUnique({ where: { id: 'INSTANCE' } });
  if (!policy?.enabled) return null;
  const settings = normalizeHelpCentre(policy.helpCentre);
  return { policy, settings, ...helpAddress(policy) };
}

export function helpSpacePath(directory: HelpDirectory, slug: string, prefix: string) {
  return prefix + (directory === 'DOCUMENTATION' ? '/docs/' : '/support/') + slug;
}

type Row = Pick<HostPortal, 'id' | 'workspaceId' | 'type' | 'mode' | 'name' | 'branding'> & {
  slug: string;
  domain: string | null;
  attached: boolean;
};

export async function resolveHelpSpace(directory: HelpDirectory, slug: string, snapshot?: Awaited<ReturnType<typeof helpCentreAvailability>>): Promise<HostPortal | { redirect: string } | null> {
  if (slug.length > 80 || !portalKey.test(slug)) return null;
  const centre = snapshot ?? await helpCentreAvailability();
  if (!centre?.address) return null;
  const { origin, prefix } = centre.address;
  if (directory === 'DOCUMENTATION' && !centre.settings.documentationEnabled) return null;
  if (directory === 'SERVICE_DESK' && !centre.settings.supportEnabled) return null;
  if(directory==='DOCUMENTATION' && centre.settings.supportEnabled) {
    const alias=await prisma.portalSlugReservation.findUnique({
      where:{directory_normalizedSlug:{directory,normalizedSlug:slug}},
      select:{expiresAt:true,portal:{select:{id:true,name:true,type:true,workspaceId:true,desiredEnabled:true,archivedAt:true,
        workspace:{select:{lifecycleStatus:true}}}}}
    });
    const desk=alias?.portal;
    if(desk?.type==='SERVICE_DESK' && !alias?.expiresAt && desk.desiredEnabled && !desk.archivedAt && desk.workspace.lifecycleStatus==='ACTIVE'){
      const basePath=helpSpacePath(directory,slug,prefix);
      return {id:desk.id,name:desk.name,workspaceId:desk.workspaceId,type:directory,mode:'RESTRICTED',branding:{},
        helpPrefix:prefix,basePath,primaryHost:origin+basePath,preview:false,challengeHash:null};
    }
  }
  const [site] = await prisma.$queryRaw<Row[]>`
    SELECT p.id, p."workspaceId", p.type, CASE WHEN p.type='DOCUMENTATION' THEN
      CASE WHEN p."portalAccess"='PUBLIC' THEN 'PUBLIC'::"PortalMode" ELSE 'RESTRICTED'::"PortalMode" END
      ELSE p.mode END AS mode, p.name, p.branding, p.slug,
           d."hostnameAscii" AS domain,
           EXISTS(SELECT 1 FROM "PortalDomain" a WHERE a."portalId" = p.id
                  AND a."detachedAt" IS NULL) AS attached
      FROM "WorkspacePortal" p
      JOIN "Workspace" w ON w.id = p."workspaceId" AND w."lifecycleStatus" = 'ACTIVE'
      JOIN "PortalPolicy" i ON i.id = 'INSTANCE' AND i.enabled
      LEFT JOIN "PortalDomain" d ON d."portalId" = p.id AND d."primary" AND d."detachedAt" IS NULL
     WHERE p.slug = ${slug} AND p.type = ${directory}::"PortalType" AND p."archivedAt" IS NULL AND p."desiredEnabled" `;
  if (!site) {
    const current = await formerDirectorySlug(directory, slug);
    return current ? { redirect: helpSpacePath(directory, current, prefix) } : null;
  }
  const basePath = helpSpacePath(directory, site.slug, prefix);
  return { ...site, helpPrefix: prefix, basePath, primaryHost: origin + basePath, preview: false, challengeHash: null };
}

export async function resolveHelpDelivery(address: string) {
  if (!address.includes('://')) return resolvePortalHost(address, 'serve');
  const centre = await helpCentreAvailability();
  if (!centre?.address) return null;
  const base = centre.address.origin + centre.address.prefix;
  if (!address.startsWith(base + '/')) return null;
  const match = /^\/(docs|support)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(address.slice(base.length));
  if (!match) return null;
  const resolved = await resolveHelpSpace(match[1] === 'docs' ? 'DOCUMENTATION' : 'SERVICE_DESK', match[2], centre);
  return resolved && !('redirect' in resolved) ? resolved : null;
}

export function centrePortal({origin, prefix}: HelpAddress): HostPortal {
  return {
    id: 'help-centre',
    workspaceId: 'help-centre',
    type: 'SERVICE_DESK',
    mode: 'PUBLIC',
    name: 'Help Centre',
    branding: {},
    helpPrefix: prefix,
    basePath: prefix,
    primaryHost: origin + prefix,
    preview: false,
    challengeHash: null,
  };
}
