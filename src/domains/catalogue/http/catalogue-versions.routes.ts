import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { canEditCatalogueEntity, canManageCatalogueGlobally } from '../core/catalogue-authz.js';
import { displayCatalogueName, normalizeCatalogueName } from '../core/catalogue-names.js';
import { findCatalogueEntity } from '../services/catalogue-entity.repository.js';

const router = Router();

const STATUSES = new Set(['PLANNED', 'RELEASED', 'ARCHIVED']);

function mapVersion(row: any) {
  return {
    ...row,
    /** API compatibility alias for pre-P15 clients */
    productId: row.productEntityId,
  };
}

router.get('/products/:productId/versions', authenticateToken, async (req: any, res: any) => {
  const productId = String(req.params.productId);
  const product = await findCatalogueEntity('product', productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });

  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const where: any = { productEntityId: productId };
  if (status === 'active') where.status = { not: 'ARCHIVED' };
  else if (STATUSES.has(status)) where.status = status;

  const items = await prisma.productVersion.findMany({
    where,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return res.json({ items: items.map(mapVersion) });
});

router.post('/products/:productId/versions', authenticateToken, async (req: any, res: any) => {
  const productId = String(req.params.productId);
  const product = await findCatalogueEntity('product', productId);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (product.archivedAt) return res.status(409).json({ error: 'Product is archived' });

  const allowed = await canEditCatalogueEntity(
    'product',
    productId,
    req.user.userId ?? req.user.id,
    req.user?.globalRole,
  );
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });

  const nameRaw = typeof req.body?.name === 'string' ? req.body.name : '';
  const name = displayCatalogueName(nameRaw);
  const nameNormalized = normalizeCatalogueName(nameRaw);
  if (!nameNormalized) return res.status(400).json({ error: 'Name is required' });

  const data: any = {
    productEntityId: productId,
    name,
    nameNormalized,
    description: typeof req.body?.description === 'string' ? req.body.description : '',
    createdByUserId: req.user.userId ?? req.user.id,
  };
  if (req.body?.startDate) data.startDate = new Date(req.body.startDate);
  if (req.body?.plannedReleaseDate) data.plannedReleaseDate = new Date(req.body.plannedReleaseDate);
  if (req.body?.status === 'RELEASED' || req.body?.status === 'PLANNED') data.status = req.body.status;
  if (req.body?.actualReleaseDate) data.actualReleaseDate = new Date(req.body.actualReleaseDate);

  try {
    const created = await prisma.productVersion.create({ data });
    return res.status(201).json(mapVersion(created));
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'Version name already exists for this product' });
    throw e;
  }
});

router.patch('/products/:productId/versions/:versionId', authenticateToken, async (req: any, res: any) => {
  const productId = String(req.params.productId);
  const versionId = String(req.params.versionId);
  const version = await prisma.productVersion.findFirst({
    where: { id: versionId, productEntityId: productId },
  });
  if (!version) return res.status(404).json({ error: 'Not found' });

  const allowed = await canEditCatalogueEntity(
    'product',
    productId,
    req.user.userId ?? req.user.id,
    req.user?.globalRole,
  );
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });

  const data: any = {};
  if (typeof req.body?.name === 'string') {
    data.name = displayCatalogueName(req.body.name);
    data.nameNormalized = normalizeCatalogueName(req.body.name);
    if (!data.nameNormalized) return res.status(400).json({ error: 'Name is required' });
  }
  if (typeof req.body?.description === 'string') data.description = req.body.description;
  if (req.body?.startDate !== undefined) {
    data.startDate = req.body.startDate ? new Date(req.body.startDate) : null;
  }
  if (req.body?.plannedReleaseDate !== undefined) {
    data.plannedReleaseDate = req.body.plannedReleaseDate ? new Date(req.body.plannedReleaseDate) : null;
  }
  if (req.body?.actualReleaseDate !== undefined) {
    data.actualReleaseDate = req.body.actualReleaseDate ? new Date(req.body.actualReleaseDate) : null;
  }
  if (typeof req.body?.status === 'string' && STATUSES.has(req.body.status)) {
    data.status = req.body.status;
    if (req.body.status === 'ARCHIVED') data.archivedAt = new Date();
    if (req.body.status === 'PLANNED' || req.body.status === 'RELEASED') data.archivedAt = null;
  }

  try {
    const updated = await prisma.productVersion.update({ where: { id: versionId }, data });
    return res.json(mapVersion(updated));
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'Version name already exists for this product' });
    throw e;
  }
});

router.post('/products/:productId/versions/:versionId/archive', authenticateToken, async (req: any, res: any) => {
  const productId = String(req.params.productId);
  const versionId = String(req.params.versionId);
  const version = await prisma.productVersion.findFirst({
    where: { id: versionId, productEntityId: productId },
  });
  if (!version) return res.status(404).json({ error: 'Not found' });
  const allowed = await canEditCatalogueEntity(
    'product',
    productId,
    req.user.userId ?? req.user.id,
    req.user?.globalRole,
  );
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  const updated = await prisma.productVersion.update({
    where: { id: versionId },
    data: { status: 'ARCHIVED', archivedAt: new Date() },
  });
  return res.json(mapVersion(updated));
});

router.post('/products/:productId/versions/:versionId/restore', authenticateToken, async (req: any, res: any) => {
  const productId = String(req.params.productId);
  const versionId = String(req.params.versionId);
  const version = await prisma.productVersion.findFirst({
    where: { id: versionId, productEntityId: productId },
  });
  if (!version) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    const allowed = await canEditCatalogueEntity(
      'product',
      productId,
      req.user.userId ?? req.user.id,
      req.user?.globalRole,
    );
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  }
  const updated = await prisma.productVersion.update({
    where: { id: versionId },
    data: { status: 'PLANNED', archivedAt: null },
  });
  return res.json(mapVersion(updated));
});

export default router;
