import type { CatalogueEntity, CatalogueEntityType, Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import type { CatalogueEntityKind } from '../core/catalogue-authz.js';
import { canonicalizeEdge, kindToEntityType } from '../core/catalogue-types.js';

const ownerInclude = {
  owner: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.CatalogueEntityInclude;

export type CatalogueEntityRow = CatalogueEntity & {
  owner?: { id: string; fullName: string | null; email: string | null } | null;
};

export async function findCatalogueEntity(
  kind: CatalogueEntityKind,
  id: string,
): Promise<CatalogueEntityRow | null> {
  return prisma.catalogueEntity.findFirst({
    where: { id, type: kindToEntityType(kind) },
    include: ownerInclude,
  });
}

export async function listCatalogueEntities(params: {
  kind: CatalogueEntityKind;
  whereExtra?: Prisma.CatalogueEntityWhereInput;
  pageSize: number;
  cursor?: string;
}): Promise<CatalogueEntityRow[]> {
  return prisma.catalogueEntity.findMany({
    where: { type: kindToEntityType(params.kind), ...(params.whereExtra || {}) },
    include: ownerInclude,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: params.pageSize + 1,
    ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
  });
}

export async function createCatalogueEntity(params: {
  kind: CatalogueEntityKind;
  name: string;
  nameNormalized: string;
  description: string;
  ownerUserId: string | null;
  createdByUserId: string;
}): Promise<CatalogueEntity> {
  return prisma.catalogueEntity.create({
    data: {
      type: kindToEntityType(params.kind),
      name: params.name,
      nameNormalized: params.nameNormalized,
      description: params.description,
      ownerUserId: params.ownerUserId,
      createdByUserId: params.createdByUserId,
    },
  });
}

export async function loadRelationshipIds(
  kind: CatalogueEntityKind,
  entityId: string,
): Promise<Record<string, string[]>> {
  const type = kindToEntityType(kind);
  if (type === 'PRODUCT') {
    const [services, components] = await Promise.all([
      prisma.catalogueRelationship.findMany({
        where: { sourceEntityId: entityId, relationshipType: 'PRODUCT_SERVICE' },
        select: { targetEntityId: true },
      }),
      prisma.catalogueRelationship.findMany({
        where: { sourceEntityId: entityId, relationshipType: 'PRODUCT_COMPONENT' },
        select: { targetEntityId: true },
      }),
    ]);
    return {
      services: services.map((r) => r.targetEntityId),
      components: components.map((r) => r.targetEntityId),
    };
  }
  if (type === 'SERVICE') {
    const [products, components] = await Promise.all([
      prisma.catalogueRelationship.findMany({
        where: { targetEntityId: entityId, relationshipType: 'PRODUCT_SERVICE' },
        select: { sourceEntityId: true },
      }),
      prisma.catalogueRelationship.findMany({
        where: { sourceEntityId: entityId, relationshipType: 'SERVICE_COMPONENT' },
        select: { targetEntityId: true },
      }),
    ]);
    return {
      products: products.map((r) => r.sourceEntityId),
      components: components.map((r) => r.targetEntityId),
    };
  }
  const [products, services] = await Promise.all([
    prisma.catalogueRelationship.findMany({
      where: { targetEntityId: entityId, relationshipType: 'PRODUCT_COMPONENT' },
      select: { sourceEntityId: true },
    }),
    prisma.catalogueRelationship.findMany({
      where: { targetEntityId: entityId, relationshipType: 'SERVICE_COMPONENT' },
      select: { sourceEntityId: true },
    }),
  ]);
  return {
    products: products.map((r) => r.sourceEntityId),
    services: services.map((r) => r.sourceEntityId),
  };
}

export async function loadRelationCounts(
  kind: CatalogueEntityKind,
  ids: string[],
): Promise<Map<string, { products: number; services: number; components: number }>> {
  const out = new Map<string, { products: number; services: number; components: number }>();
  for (const id of ids) out.set(id, { products: 0, services: 0, components: 0 });
  if (!ids.length) return out;
  const type = kindToEntityType(kind);

  if (type === 'PRODUCT') {
    const [services, components] = await Promise.all([
      prisma.catalogueRelationship.groupBy({
        by: ['sourceEntityId'],
        where: { sourceEntityId: { in: ids }, relationshipType: 'PRODUCT_SERVICE' },
        _count: { _all: true },
      }),
      prisma.catalogueRelationship.groupBy({
        by: ['sourceEntityId'],
        where: { sourceEntityId: { in: ids }, relationshipType: 'PRODUCT_COMPONENT' },
        _count: { _all: true },
      }),
    ]);
    for (const row of services) out.get(row.sourceEntityId)!.services = row._count._all;
    for (const row of components) out.get(row.sourceEntityId)!.components = row._count._all;
    return out;
  }

  if (type === 'SERVICE') {
    const [products, components] = await Promise.all([
      prisma.catalogueRelationship.groupBy({
        by: ['targetEntityId'],
        where: { targetEntityId: { in: ids }, relationshipType: 'PRODUCT_SERVICE' },
        _count: { _all: true },
      }),
      prisma.catalogueRelationship.groupBy({
        by: ['sourceEntityId'],
        where: { sourceEntityId: { in: ids }, relationshipType: 'SERVICE_COMPONENT' },
        _count: { _all: true },
      }),
    ]);
    for (const row of products) out.get(row.targetEntityId)!.products = row._count._all;
    for (const row of components) out.get(row.sourceEntityId)!.components = row._count._all;
    return out;
  }

  const [products, services] = await Promise.all([
    prisma.catalogueRelationship.groupBy({
      by: ['targetEntityId'],
      where: { targetEntityId: { in: ids }, relationshipType: 'PRODUCT_COMPONENT' },
      _count: { _all: true },
    }),
    prisma.catalogueRelationship.groupBy({
      by: ['targetEntityId'],
      where: { targetEntityId: { in: ids }, relationshipType: 'SERVICE_COMPONENT' },
      _count: { _all: true },
    }),
  ]);
  for (const row of products) out.get(row.targetEntityId)!.products = row._count._all;
  for (const row of services) out.get(row.targetEntityId)!.services = row._count._all;
  return out;
}

export async function upsertCanonicalRelationship(
  leftKind: CatalogueEntityKind,
  leftId: string,
  rightKind: CatalogueEntityKind,
  rightId: string,
): Promise<void> {
  const edge = canonicalizeEdge(leftKind, leftId, rightKind, rightId);
  if (!edge) throw Object.assign(new Error('Invalid relationship pair'), { status: 400 });
  await prisma.catalogueRelationship.upsert({
    where: {
      sourceEntityId_targetEntityId_relationshipType: {
        sourceEntityId: edge.sourceEntityId,
        targetEntityId: edge.targetEntityId,
        relationshipType: edge.relationshipType,
      },
    },
    create: edge,
    update: {},
  });
}

export async function deleteCanonicalRelationship(
  leftKind: CatalogueEntityKind,
  leftId: string,
  rightKind: CatalogueEntityKind,
  rightId: string,
): Promise<void> {
  const edge = canonicalizeEdge(leftKind, leftId, rightKind, rightId);
  if (!edge) throw Object.assign(new Error('Invalid relationship pair'), { status: 400 });
  await prisma.catalogueRelationship.deleteMany({
    where: {
      sourceEntityId: edge.sourceEntityId,
      targetEntityId: edge.targetEntityId,
      relationshipType: edge.relationshipType,
    },
  });
}

export async function attachEntityToWorkspace(workspaceId: string, entityId: string): Promise<void> {
  await prisma.catalogueWorkspace.upsert({
    where: { workspaceId_entityId: { workspaceId, entityId } },
    create: { workspaceId, entityId },
    update: {},
  });
}

export async function detachEntityFromWorkspace(workspaceId: string, entityId: string): Promise<number> {
  const result = await prisma.catalogueWorkspace.deleteMany({ where: { workspaceId, entityId } });
  return result.count;
}

export async function listWorkspaceEntities(
  workspaceId: string,
  type: CatalogueEntityType,
): Promise<
  Array<{
    entityId: string;
    attachedAt: Date;
    entity: CatalogueEntityRow;
  }>
> {
  const rows = await prisma.catalogueWorkspace.findMany({
    where: { workspaceId, entity: { type } },
    include: { entity: { include: ownerInclude } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((r) => ({
    entityId: r.entityId,
    attachedAt: r.createdAt,
    entity: r.entity,
  }));
}

export type ComponentSource = 'product' | 'service' | 'direct';

export async function loadWorkspaceComponentAvailability(workspaceId: string) {
  const [attached, wp, ws] = await Promise.all([
    prisma.catalogueWorkspace.findMany({
      where: { workspaceId, entity: { type: 'COMPONENT' } },
      select: { entityId: true, createdAt: true },
    }),
    prisma.catalogueWorkspace.findMany({
      where: { workspaceId, entity: { type: 'PRODUCT' } },
      select: { entityId: true },
    }),
    prisma.catalogueWorkspace.findMany({
      where: { workspaceId, entity: { type: 'SERVICE' } },
      select: { entityId: true },
    }),
  ]);
  const productIds = wp.map((r) => r.entityId);
  const serviceIds = ws.map((r) => r.entityId);
  const directById = new Map(attached.map((r) => [r.entityId, r.createdAt]));

  const [viaProduct, viaService] = await Promise.all([
    productIds.length
      ? prisma.catalogueRelationship.findMany({
          where: { sourceEntityId: { in: productIds }, relationshipType: 'PRODUCT_COMPONENT' },
          select: { targetEntityId: true },
        })
      : Promise.resolve([] as { targetEntityId: string }[]),
    serviceIds.length
      ? prisma.catalogueRelationship.findMany({
          where: { sourceEntityId: { in: serviceIds }, relationshipType: 'SERVICE_COMPONENT' },
          select: { targetEntityId: true },
        })
      : Promise.resolve([] as { targetEntityId: string }[]),
  ]);

  const sourcesById = new Map<string, Set<ComponentSource>>();
  const bump = (id: string, source: ComponentSource) => {
    if (!sourcesById.has(id)) sourcesById.set(id, new Set());
    sourcesById.get(id)!.add(source);
  };
  for (const row of viaProduct) bump(row.targetEntityId, 'product');
  for (const row of viaService) bump(row.targetEntityId, 'service');
  for (const id of directById.keys()) bump(id, 'direct');

  return { sourcesById, directById, productIds, serviceIds };
}
