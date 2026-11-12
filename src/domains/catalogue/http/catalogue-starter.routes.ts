/**
 * NG-759-P16 — admin starter-catalogue status + explicit generate (existing instances).
 */
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { seedStarterCatalogue } from '../../../platform/seeding/seeds/starter-catalogue.seed.js';
import { STARTER_CATALOGUE_SEED_VERSION } from '../../../platform/seeding/seeds/starter-catalogue.fixture.js';
import { canManageCatalogueGlobally } from '../core/catalogue-authz.js';

const router = Router();

router.get('/starter-sample', authenticateToken, async (req: any, res: any) => {
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { starterCatalogueSeedVersion: true, starterCatalogueSeededAt: true },
  });
  const sampleCount = await prisma.catalogueEntity.count({ where: { seedKey: { not: null } } });
  const seeded =
    (settings?.starterCatalogueSeedVersion != null &&
      settings.starterCatalogueSeedVersion >= STARTER_CATALOGUE_SEED_VERSION) ||
    sampleCount > 0;
  return res.json({
    seeded,
    sampleCount,
    seedVersion: settings?.starterCatalogueSeedVersion ?? null,
    seededAt: settings?.starterCatalogueSeededAt ?? null,
    canGenerate: !seeded,
  });
});

router.post('/starter-sample', authenticateToken, async (req: any, res: any) => {
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    const result = await seedStarterCatalogue(prisma, { createdByUserId: req.user?.id ?? null });
    const sampleCount = await prisma.catalogueEntity.count({ where: { seedKey: { not: null } } });
    return res.json({
      status: result.status,
      sampleCount,
      seedVersion: STARTER_CATALOGUE_SEED_VERSION,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'Failed to generate starter catalogue';
    return res.status(409).json({ error: message });
  }
});

export default router;
