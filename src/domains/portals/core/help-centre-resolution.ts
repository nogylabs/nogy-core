import prisma from '../../../platform/persistence/prisma.js';
import { resolvePortalHost } from './host-resolution.js';
import { installationOrigin, portalKey, formerDirectorySlug } from './path-resolution.js';
import { normalizeHelpCentre } from './help-centre-settings.js';
import type { HostPortal } from './identity.js';

export type HelpDirectory = 'DOCUMENTATION' | 'SERVICE_DESK';

export async function helpCentreAvailability() {
  const policy = await prisma.portalPolicy.findUnique({ where: { id: 'INSTANCE' } });
  if (!policy?.enabled) return null;
  const settings = normalizeHelpCentre(policy.helpCentre);
  return { policy, settings };
}

export function helpSpacePath(directory: HelpDirectory, slug: string) {
  return (directory === 'DOCUMENTATION' ? '/help/docs/' : '/help/support/') + slug;
}

type Row = Pick<HostPortal, 'id' | 'workspaceId' | 'type' | 'mode' | 'name' | 'branding'> & {
  slug: string;
  domain: string | null;
  attached: boolean;
};

export async function resolveHelpSpace(directory: HelpDirectory, slug: string): Promise<HostPortal | { redirect: string } | null> {
  if (slug.length > 80 || !portalKey.test(slug)) return null;
  const centre = await helpCentreAvailability();
  if (!centre) return null;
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
      const origin=installationOrigin();
      if(!origin)return null;
      const basePath=helpSpacePath(directory,slug);
      return {id:desk.id,name:desk.name,workspaceId:desk.workspaceId,type:directory,mode:'RESTRICTED',branding:{},
        basePath,primaryHost:origin+basePath,preview:false,challengeHash:null};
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
    return current ? { redirect: helpSpacePath(directory, current) } : null;
  }
  const origin = installationOrigin();
  if (!origin) return null;
  const basePath = helpSpacePath(directory, site.slug);
  return { ...site, basePath, primaryHost: origin + basePath, preview: false, challengeHash: null };
}

export async function resolveHelpDelivery(address: string) {
  const origin = installationOrigin();
  if (!origin || !address.startsWith(origin + '/help/')) return resolvePortalHost(address, 'serve');
  const match = /^\/help\/(docs|support)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(address.slice(origin.length));
  if (!match) return null;
  const resolved = await resolveHelpSpace(match[1] === 'docs' ? 'DOCUMENTATION' : 'SERVICE_DESK', match[2]);
  return resolved && !('redirect' in resolved) ? resolved : null;
}

export function centrePortal(): HostPortal | null {
  const origin = installationOrigin();
  if (!origin) return null;
  return {
    id: 'help-centre',
    workspaceId: 'help-centre',
    type: 'SERVICE_DESK',
    mode: 'PUBLIC',
    name: 'Help Centre',
    branding: {},
    basePath: '/help',
    primaryHost: origin + '/help',
    preview: false,
    challengeHash: null,
  };
}
