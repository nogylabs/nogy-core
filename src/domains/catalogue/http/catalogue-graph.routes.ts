import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { entityTypeToKind } from '../core/catalogue-types.js';

const router = Router();

type Kind = 'product' | 'service' | 'component';

router.get('/relationships/graph', authenticateToken, async (req: any, res: any) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const typesRaw = typeof req.query.types === 'string' ? req.query.types : 'product,service,component';
  const types = new Set(
    typesRaw
      .split(',')
      .map((t: string) => t.trim())
      .filter((t: string): t is Kind => t === 'product' || t === 'service' || t === 'component'),
  );
  if (types.size === 0) {
    return res.json({ nodes: [], edges: [], caps: { default: 60, search: 100 } });
  }

  const typeFilter = [...types].map((k) =>
    k === 'product' ? 'PRODUCT' : k === 'service' ? 'SERVICE' : 'COMPONENT',
  ) as Array<'PRODUCT' | 'SERVICE' | 'COMPONENT'>;

  const [entities, relationships] = await Promise.all([
    prisma.catalogueEntity.findMany({
      where: { archivedAt: null, type: { in: typeFilter } },
      select: { id: true, type: true, name: true, description: true, ownerUserId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.catalogueRelationship.findMany({
      where: {
        relationshipType: { in: ['PRODUCT_SERVICE', 'PRODUCT_COMPONENT', 'SERVICE_COMPONENT'] },
      },
      select: { sourceEntityId: true, targetEntityId: true },
    }),
  ]);

  const nodes = entities.map((e) => ({
    id: e.id,
    type: entityTypeToKind(e.type),
    name: e.name,
    description: e.description,
    ownerUserId: e.ownerUserId,
  }));

  const idSet = new Set(nodes.map((n) => n.id));
  const edgeSeen = new Set<string>();
  const edges: Array<{ from: string; to: string }> = [];

  const pushEdge = (a: string, b: string) => {
    if (!idSet.has(a) || !idSet.has(b)) return;
    const key = [a, b].sort().join('::');
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push({ from: a, to: b });
  };

  for (const row of relationships) pushEdge(row.sourceEntityId, row.targetEntityId);

  const filteredNodes = q
    ? nodes.filter((n) => n.name.toLowerCase().includes(q) || (n.description || '').toLowerCase().includes(q))
    : nodes;

  return res.json({
    nodes: q ? nodes : filteredNodes,
    edges,
    meta: {
      query: q || null,
      types: [...types],
      nodeCount: nodes.length,
      edgeCount: edges.length,
      caps: { default: 60, search: 100 },
      matchedNodeIds: q ? filteredNodes.map((n) => n.id) : null,
    },
  });
});

export default router;
