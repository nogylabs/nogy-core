import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { getCatalogueActivitySummary } from '../services/catalogue-activity-counts.service.js';
import { findCatalogueEntity } from '../services/catalogue-entity.repository.js';

const router = Router();

type Kind = 'product' | 'service' | 'component';

function parseKind(raw: string): Kind | null {
  if (raw === 'products') return 'product';
  if (raw === 'services') return 'service';
  if (raw === 'components') return 'component';
  return null;
}

router.get('/:kindPlural/:id/activity-summary', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const id = String(req.params.id);
  if (!(await findCatalogueEntity(kind, id))) return res.status(404).json({ error: 'Not found' });

  const summary = await getCatalogueActivitySummary({
    entityKind: kind,
    entityId: id,
    fieldBindingReady: true,
  });
  return res.json(summary);
});

router.get(
  '/products/:productId/versions/:versionId/activity-summary',
  authenticateToken,
  async (req: any, res: any) => {
    const productId = String(req.params.productId);
    const versionId = String(req.params.versionId);
    const version = await prisma.productVersion.findFirst({
      where: { id: versionId, productEntityId: productId },
      select: { id: true },
    });
    if (!version) return res.status(404).json({ error: 'Not found' });

    const summary = await getCatalogueActivitySummary({
      entityKind: 'version',
      entityId: versionId,
      fieldBindingReady: true,
    });
    return res.json(summary);
  },
);

export default router;
