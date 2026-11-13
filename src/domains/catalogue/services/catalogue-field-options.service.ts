import prisma from '../../../platform/persistence/prisma.js';

export type CatalogueFieldSource = 'product' | 'service' | 'component' | 'productVersion';

export type CatalogueFieldOption = {
  id: string;
  label: string;
  kind: CatalogueFieldSource;
  meta?: Record<string, string | null>;
};

/**
 * Workspace-eligible catalogue options for activity field selectors (NG-759-P8/P15).
 * Products/Services: workspace attachments only.
 * Components: inherited via attached P/S UNION direct Workspace Components (always eligible).
 * Versions: versions of attached products.
 */
export async function listCatalogueFieldOptions(params: {
  workspaceId: string;
  source: CatalogueFieldSource;
  productIds?: string[];
  serviceIds?: string[];
}): Promise<CatalogueFieldOption[]> {
  const { workspaceId, source } = params;

  if (source === 'product') {
    const rows = await prisma.catalogueWorkspace.findMany({
      where: { workspaceId, entity: { type: 'PRODUCT', archivedAt: null } },
      include: { entity: { select: { id: true, name: true } } },
      orderBy: { entity: { name: 'asc' } },
    });
    return rows.map((r) => ({ id: r.entity.id, label: r.entity.name, kind: 'product' }));
  }

  if (source === 'service') {
    let serviceIds: string[] | null = null;
    if (params.productIds?.length) {
      const links = await prisma.catalogueRelationship.findMany({
        where: {
          sourceEntityId: { in: params.productIds },
          relationshipType: 'PRODUCT_SERVICE',
        },
        select: { targetEntityId: true },
      });
      serviceIds = [...new Set(links.map((l) => l.targetEntityId))];
    }
    const rows = await prisma.catalogueWorkspace.findMany({
      where: {
        workspaceId,
        entity: { type: 'SERVICE', archivedAt: null },
        ...(serviceIds ? { entityId: { in: serviceIds } } : {}),
      },
      include: { entity: { select: { id: true, name: true } } },
      orderBy: { entity: { name: 'asc' } },
    });
    return rows.map((r) => ({ id: r.entity.id, label: r.entity.name, kind: 'service' }));
  }

  if (source === 'component') {
    const [wp, ws, wd] = await Promise.all([
      prisma.catalogueWorkspace.findMany({
        where: { workspaceId, entity: { type: 'PRODUCT' } },
        select: { entityId: true },
      }),
      prisma.catalogueWorkspace.findMany({
        where: { workspaceId, entity: { type: 'SERVICE' } },
        select: { entityId: true },
      }),
      prisma.catalogueWorkspace.findMany({
        where: { workspaceId, entity: { type: 'COMPONENT' } },
        select: { entityId: true },
      }),
    ]);
    let productIds = wp.map((r) => r.entityId);
    let serviceIds = ws.map((r) => r.entityId);
    if (params.productIds?.length) {
      productIds = productIds.filter((id) => params.productIds!.includes(id));
    }
    if (params.serviceIds?.length) {
      serviceIds = serviceIds.filter((id) => params.serviceIds!.includes(id));
    }
    const [pc, sc] = await Promise.all([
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
    const ids = [
      ...new Set([
        ...pc.map((r) => r.targetEntityId),
        ...sc.map((r) => r.targetEntityId),
        ...wd.map((r) => r.entityId),
      ]),
    ];
    if (!ids.length) return [];
    const components = await prisma.catalogueEntity.findMany({
      where: { id: { in: ids }, type: 'COMPONENT', archivedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return components.map((c) => ({ id: c.id, label: c.name, kind: 'component' }));
  }

  const attached = await prisma.catalogueWorkspace.findMany({
    where: { workspaceId, entity: { type: 'PRODUCT' } },
    select: { entityId: true },
  });
  let productIds = attached.map((r) => r.entityId);
  if (params.productIds?.length) {
    productIds = productIds.filter((id) => params.productIds!.includes(id));
  }
  if (!productIds.length) return [];
  const [versions, products] = await Promise.all([
    prisma.productVersion.findMany({
      where: { productEntityId: { in: productIds }, status: { not: 'ARCHIVED' } },
      orderBy: [{ productEntityId: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, productEntityId: true, status: true },
    }),
    prisma.catalogueEntity.findMany({
      where: { id: { in: productIds }, type: 'PRODUCT' },
      select: { id: true, name: true },
    }),
  ]);
  const productNameById = new Map(products.map((p) => [p.id, p.name]));
  return versions.map((v) => {
    const productName = productNameById.get(v.productEntityId) || 'Product';
    return {
      id: v.id,
      label: `${productName} - ${v.name}`,
      kind: 'productVersion' as const,
      meta: {
        productId: v.productEntityId,
        productName,
        versionName: v.name,
        status: v.status,
      },
    };
  });
}
