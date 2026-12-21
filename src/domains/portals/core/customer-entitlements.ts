import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError } from './validation.js';
import { helpCentreAvailability } from './help-centre-resolution.js';

const activeContact = {
  disabledAt: null,
  verifiedAt: { not: null },
  OR: [{ linkedUserId: null }, { linkedUser: { isAccountEnabled: true, emailVerified: true, lifecycleStatus: 'ACTIVE' as const } }],
};

export async function contactCanUseSupport(contactId: string) {
  return Boolean(await prisma.portalContact.findFirst({ where: { id: contactId, ...activeContact }, select: { id: true } }));
}

export async function entitledServiceDesk(contactId: string, portalId: string, type: "SERVICE_DESK" | "DOCUMENTATION" = "SERVICE_DESK") {
  const centre = await helpCentreAvailability();
  if (!(type === 'DOCUMENTATION' ? centre?.settings.documentationEnabled : centre?.settings.supportEnabled)) return false;
  if (!(await contactCanUseSupport(contactId))) return false;
  const portal = await prisma.workspacePortal.findFirst({
    where: {
      id: portalId,
      ...(type==='DOCUMENTATION' && centre?.settings.supportEnabled ? {type:{in:['DOCUMENTATION','SERVICE_DESK']}} : {type}),
      desiredEnabled: true,
      archivedAt: null,
      workspace: { lifecycleStatus: 'ACTIVE' },
    },
    select: {
      id: true,
      portalAccess: true,
      workspace: { select: { organisationScope: true, organisationLinks: { select: { organizationId: true } } } },
    },
  });
  if (!portal || portal.portalAccess === 'PUBLIC') return false;
  if (portal.portalAccess === 'OPEN') return true;
  if (portal.workspace.organisationScope !== 'SELECTED') return false;
  const selected = portal.workspace.organisationLinks.map((row) => row.organizationId);
  if (!selected.length) return false;
  return Boolean(await prisma.organizationMember.findFirst({
    where: {
      contactId,
      revokedAt: null,
      organizationId: { in: selected },
      organization: { disabledAt: null },
    },
    select: { contactId: true },
  }));
}

export async function requireDeskEntitlement(contactId: string, portalId: string) {
  if (!(await entitledServiceDesk(contactId, portalId))) throw new RegistryError(404, 'This page is unavailable.');
}

export async function listEntitledDesks(contactId: string) {
  const portals = await prisma.workspacePortal.findMany({
    where: { type: 'SERVICE_DESK', desiredEnabled: true, archivedAt: null, workspace: { lifecycleStatus: 'ACTIVE' } },
    select: { id: true, workspaceId:true, slug: true, name: true, supportDescription:true },
    orderBy: { name: 'asc' },
  });
  const desks = [];
  const {requestTypeCount}=await import('./support.js');
  for (const portal of portals) {
    if (await entitledServiceDesk(contactId, portal.id)) desks.push({ slug: portal.slug, name: portal.name, description:portal.supportDescription, requestTypeCount:await requestTypeCount(portal,contactId) });
  }
  return desks;
}

export async function preferenceGrant(contactId: string, portalId: string) {
  const where = { portalId_contactId_kind: { portalId, contactId, kind: 'CUSTOMER' } };
  const existing = await prisma.portalGrant.findUnique({ where });
  if (!existing) return prisma.portalGrant.create({ data: { portalId, contactId, kind: 'CUSTOMER' } });
  if (existing.revokedAt) return prisma.portalGrant.update({ where: { id: existing.id }, data: { revokedAt: null, version: { increment: 1 } } });
  return existing;
}

export async function deskPortalAccess(portalId: string) {
  const portal = await prisma.workspacePortal.findFirst({
    where: { id: portalId, archivedAt: null },
    select: {
      portalAccess: true,
      workspaceId: true,
      workspace: {
        select: {
          organisationScope: true,
          organisationLinks: { select: { organization: { select: { id: true, name: true, disabledAt: true } } } },
        },
      },
    },
  });
  if (!portal) return null;
  const organisations = portal.workspace.organisationScope === 'SELECTED'
    ? portal.workspace.organisationLinks.map((row) => row.organization).filter((org) => !org.disabledAt).map(({ id, name }) => ({ id, name }))
    : [];
  return {
    portalAccess: portal.portalAccess,
    organisationScope: portal.workspace.organisationScope,
    organisations,
    organisationCount: organisations.length,
  };
}
