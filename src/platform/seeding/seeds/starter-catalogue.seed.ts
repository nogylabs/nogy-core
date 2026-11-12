/**
 * NG-759-P14 — idempotent starter catalogue seed for cold first-install only.
 * Never overwrite user-edited rows; never attach workspaces; never run on upgrade warm path.
 */
import type { PrismaClient } from '@prisma/client';
import prisma from '../../persistence/prisma.js';
import { normalizeCatalogueName } from '../../../domains/catalogue/core/catalogue-names.js';
import {
  STARTER_CATALOGUE_SEED_VERSION,
  STARTER_EDGES,
  STARTER_ENTITIES,
  STARTER_VERSIONS,
} from './starter-catalogue.fixture.js';

export type SeedStarterCatalogueResult = {
  status: 'skipped_already_seeded' | 'seeded';
  entityIdsBySeedKey: Record<string, string>;
};

export async function seedStarterCatalogue(
  client: PrismaClient = prisma,
  options?: { createdByUserId?: string | null },
): Promise<SeedStarterCatalogueResult> {
  const settings = await client.instanceSettings.findUnique({ where: { id: 'INSTANCE' } });
  if (
    settings?.starterCatalogueSeedVersion != null &&
    settings.starterCatalogueSeedVersion >= STARTER_CATALOGUE_SEED_VERSION
  ) {
    const existing = await client.catalogueEntity.findMany({
      where: { seedKey: { not: null } },
      select: { id: true, seedKey: true },
    });
    const map: Record<string, string> = {};
    for (const row of existing) {
      if (row.seedKey) map[row.seedKey] = row.id;
    }
    return { status: 'skipped_already_seeded', entityIdsBySeedKey: map };
  }

  const createdByUserId = options?.createdByUserId ?? null;
  const entityIdsBySeedKey: Record<string, string> = {};
  const collisions: string[] = [];

  await client.$transaction(async (tx) => {
    for (const ent of STARTER_ENTITIES) {
      const byKey = await tx.catalogueEntity.findUnique({ where: { seedKey: ent.seedKey } });
      if (byKey) {
        entityIdsBySeedKey[ent.seedKey] = byKey.id;
        continue;
      }

      const nameNormalized = normalizeCatalogueName(ent.name);
      const byName = await tx.catalogueEntity.findUnique({
        where: { type_nameNormalized: { type: ent.type, nameNormalized } },
      });
      if (byName) {
        // Never hijack a user/system row that lacks our seed key.
        collisions.push(`${ent.type}:${ent.name}`);
        continue;
      }

      const created = await tx.catalogueEntity.create({
        data: {
          id: ent.id,
          type: ent.type,
          name: ent.name,
          nameNormalized,
          description: ent.description,
          seedKey: ent.seedKey,
          createdByUserId,
        },
      });
      entityIdsBySeedKey[ent.seedKey] = created.id;
    }

    if (collisions.length > 0) {
      throw new Error(
        `[starter-catalogue] Name collision(s) with non-sample rows; refusing to overwrite: ${collisions.join(', ')}`,
      );
    }

    for (const ver of STARTER_VERSIONS) {
      const productId = entityIdsBySeedKey[ver.productSeedKey];
      if (!productId) {
        throw new Error(`[starter-catalogue] Missing product for version ${ver.name}: ${ver.productSeedKey}`);
      }
      const nameNormalized = normalizeCatalogueName(ver.name);
      const existing = await tx.productVersion.findUnique({
        where: {
          productEntityId_nameNormalized: { productEntityId: productId, nameNormalized },
        },
      });
      if (existing) continue;
      await tx.productVersion.create({
        data: {
          id: ver.id,
          productEntityId: productId,
          name: ver.name,
          nameNormalized,
          status: ver.status,
          createdByUserId,
        },
      });
    }

    for (const edge of STARTER_EDGES) {
      const sourceEntityId = entityIdsBySeedKey[edge.sourceSeedKey];
      const targetEntityId = entityIdsBySeedKey[edge.targetSeedKey];
      if (!sourceEntityId || !targetEntityId) {
        throw new Error(
          `[starter-catalogue] Missing endpoints for ${edge.relationshipType}: ${edge.sourceSeedKey} → ${edge.targetSeedKey}`,
        );
      }
      const existing = await tx.catalogueRelationship.findUnique({
        where: {
          sourceEntityId_targetEntityId_relationshipType: {
            sourceEntityId,
            targetEntityId,
            relationshipType: edge.relationshipType,
          },
        },
      });
      if (existing) continue;
      await tx.catalogueRelationship.create({
        data: {
          sourceEntityId,
          targetEntityId,
          relationshipType: edge.relationshipType,
        },
      });
    }

    await tx.instanceSettings.upsert({
      where: { id: 'INSTANCE' },
      create: {
        id: 'INSTANCE',
        starterCatalogueSeedVersion: STARTER_CATALOGUE_SEED_VERSION,
        starterCatalogueSeededAt: new Date(),
      },
      update: {
        starterCatalogueSeedVersion: STARTER_CATALOGUE_SEED_VERSION,
        starterCatalogueSeededAt: new Date(),
      },
    });
  });

  console.log(
    `[starter-catalogue] Seeded v${STARTER_CATALOGUE_SEED_VERSION}: ` +
      `${STARTER_ENTITIES.filter((e) => e.type === 'PRODUCT').length} products, ` +
      `${STARTER_ENTITIES.filter((e) => e.type === 'SERVICE').length} services, ` +
      `${STARTER_ENTITIES.filter((e) => e.type === 'COMPONENT').length} components, ` +
      `${STARTER_VERSIONS.length} versions, ${STARTER_EDGES.length} edges`,
  );

  return { status: 'seeded', entityIdsBySeedKey };
}
