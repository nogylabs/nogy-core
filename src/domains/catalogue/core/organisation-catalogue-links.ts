import prisma from '../../../platform/persistence/prisma.js';
import { canEditCatalogueEntity, canManageCatalogueGlobally } from './catalogue-authz.js';
import { RegistryError, invalid } from '../../portals/core/validation.js';

export async function listOrganisationCatalogue(organisationId: string) {
  const organisation = await prisma.customerOrganization.findFirst({
    where: { id: organisationId, catalogueKey: { not: null } },
    select: {
      id: true,
      name: true,
      description: true,
      ownerUserId: true,
      owner: { select: { id: true, fullName: true, email: true } },
      disabledAt: true,
      members: { where: { revokedAt: null }, select: { contactId: true } },
      workspaces: { select: { workspace: { select: { id: true, name: true, slug: true } } } },
      portals: { where: { enabled: true }, select: { portal: { select: { workspace: { select: { id: true, name: true, slug: true } } } } } },
      catalogueLinks: {
        select: { entity: { select: { id: true, type: true, name: true, archivedAt: true } } },
      },
    },
  });
  if (!organisation) throw new RegistryError(404, 'Organisation not found');
  const links = organisation.catalogueLinks
    .map((row) => row.entity)
    .filter((entity) => !entity.archivedAt && (entity.type === 'PRODUCT' || entity.type === 'SERVICE'));
  const workspaces = [...organisation.workspaces.map((row) => row.workspace), ...organisation.portals.map((row) => row.portal.workspace)]
    .filter((workspace, index, rows) => rows.findIndex((row) => row.id === workspace.id) === index);
  return {
    id: organisation.id,
    name: organisation.name,
    description: organisation.description,
    ownerUserId: organisation.ownerUserId,
    owner: organisation.owner,
    disabledAt: organisation.disabledAt,
    customerCount: organisation.members.length,
    workspaces,
    products: links.filter((entity) => entity.type === 'PRODUCT'),
    services: links.filter((entity) => entity.type === 'SERVICE'),
  };
}

export async function syncOrganisationCatalogueLinks(
  organisationId: string,
  entityIds: unknown,
  actor: { userId: string; globalRole?: string },
) {
  if (!Array.isArray(entityIds) || entityIds.some((id) => typeof id !== 'string')) invalid('Choose products and services');
  const ids = [...new Set(entityIds as string[])];
  const organisation = await prisma.customerOrganization.findFirst({
    where: { id: organisationId, catalogueKey: { not: null } },
    select: { id: true },
  });
  if (!organisation) throw new RegistryError(404, 'Organisation not found');
  const entities = ids.length
    ? await prisma.catalogueEntity.findMany({
        where: { id: { in: ids }, archivedAt: null, type: { in: ['PRODUCT', 'SERVICE'] } },
        select: { id: true, type: true },
      })
    : [];
  if (entities.length !== ids.length) invalid('Choose active products and services');
  if (!canManageCatalogueGlobally(actor.globalRole)) {
    for (const entity of entities) {
      const kind = entity.type === 'PRODUCT' ? 'product' : 'service';
      if (!(await canEditCatalogueEntity(kind, entity.id, actor.userId, actor.globalRole))) {
        throw new RegistryError(403, 'Catalogue edit access required');
      }
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.organizationCatalogueLink.deleteMany({ where: { organizationId: organisationId } });
    if (ids.length) {
      await tx.organizationCatalogueLink.createMany({
        data: ids.map((entityId) => ({ organizationId: organisationId, entityId })),
      });
    }
  });
  return listOrganisationCatalogue(organisationId);
}

export async function organisationLinksForEntity(entityId: string) {
  return prisma.organizationCatalogueLink.findMany({
    where: { entityId },
    select: { organization: { select: { id: true, name: true, disabledAt: true } } },
    orderBy: { organization: { name: 'asc' } },
  });
}
