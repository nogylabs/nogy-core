import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { canEditCatalogueRelation, type CatalogueEntityKind } from '../core/catalogue-authz.js';
import {
  deleteCanonicalRelationship,
  findCatalogueEntity,
  upsertCanonicalRelationship,
} from '../services/catalogue-entity.repository.js';

const router = Router();

function parseKind(raw: string): CatalogueEntityKind | null {
  if (raw === 'products') return 'product';
  if (raw === 'services') return 'service';
  if (raw === 'components') return 'component';
  return null;
}

router.put(
  '/:kindPlural/:id/relationships/:relatedPlural/:relatedId',
  authenticateToken,
  async (req: any, res: any) => {
    const kind = parseKind(String(req.params.kindPlural));
    const relatedKind = parseKind(String(req.params.relatedPlural));
    if (!kind || !relatedKind) return res.status(404).json({ error: 'Not found' });

    const leftId = String(req.params.id);
    const rightId = String(req.params.relatedId);

    const allowed = await canEditCatalogueRelation(
      { kind, id: leftId },
      { kind: relatedKind, id: rightId },
      req.user.userId ?? req.user.id,
      req.user?.globalRole,
    );
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const [left, right] = await Promise.all([
      findCatalogueEntity(kind, leftId),
      findCatalogueEntity(relatedKind, rightId),
    ]);
    if (!left || !right) return res.status(404).json({ error: 'Not found' });
    if (left.archivedAt || right.archivedAt) {
      return res.status(409).json({ error: 'Cannot link archived catalogue entities' });
    }

    try {
      await upsertCanonicalRelationship(kind, leftId, relatedKind, rightId);
      return res.status(204).send();
    } catch (e: any) {
      if (e?.status === 400) return res.status(400).json({ error: e.message });
      if (e?.code === 'P2002') return res.status(204).send();
      throw e;
    }
  },
);

router.delete(
  '/:kindPlural/:id/relationships/:relatedPlural/:relatedId',
  authenticateToken,
  async (req: any, res: any) => {
    const kind = parseKind(String(req.params.kindPlural));
    const relatedKind = parseKind(String(req.params.relatedPlural));
    if (!kind || !relatedKind) return res.status(404).json({ error: 'Not found' });

    const leftId = String(req.params.id);
    const rightId = String(req.params.relatedId);

    const allowed = await canEditCatalogueRelation(
      { kind, id: leftId },
      { kind: relatedKind, id: rightId },
      req.user.userId ?? req.user.id,
      req.user?.globalRole,
    );
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    try {
      await deleteCanonicalRelationship(kind, leftId, relatedKind, rightId);
      return res.status(204).send();
    } catch (e: any) {
      if (e?.status === 400) return res.status(400).json({ error: e.message });
      throw e;
    }
  },
);

export default router;
