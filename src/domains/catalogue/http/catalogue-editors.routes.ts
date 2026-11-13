import { Router } from 'express';
import type { CatalogueEntityType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { canManageCatalogueGlobally, type CatalogueEntityKind } from '../core/catalogue-authz.js';
import { findCatalogueEntity } from '../services/catalogue-entity.repository.js';
import { kindToEntityType } from '../core/catalogue-types.js';

const router = Router();

function parseKind(raw: string): CatalogueEntityKind | null {
  if (raw === 'products') return 'product';
  if (raw === 'services') return 'service';
  if (raw === 'components') return 'component';
  return null;
}

function parseKindQuery(raw: unknown): CatalogueEntityKind | null {
  if (raw === 'product' || raw === 'service' || raw === 'component') return raw;
  return null;
}

function parseKindPluralParam(raw: string): 'product' | 'service' | null {
  if (raw === 'products') return 'product';
  if (raw === 'services') return 'service';
  return null;
}

/** NG-759-P17 — one row per manager (kind-wide + entity grants merged). */
router.get('/editors/summary', authenticateToken, async (req: any, res: any) => {
  const kind = parseKindQuery(req.query.kind);
  if (!kind || kind === 'component') {
    return res.status(400).json({ error: 'kind must be product or service' });
  }
  const type: CatalogueEntityType = kindToEntityType(kind);
  const entities = await prisma.catalogueEntity.findMany({
    where: { type, archivedAt: null },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const entityIds = entities.map((e) => e.id);
  const nameById = new Map(entities.map((e) => [e.id, e.name]));
  const totalCount = entities.length;

  const [kindRows, editorRows] = await Promise.all([
    prisma.catalogueKindManager.findMany({
      where: { kind: type },
      select: { userId: true },
    }),
    entityIds.length
      ? prisma.catalogueEditor.findMany({
          where: { entityId: { in: entityIds } },
          select: { userId: true, entityId: true },
        })
      : Promise.resolve([] as Array<{ userId: string; entityId: string }>),
  ]);

  const kindWide = new Set(kindRows.map((r) => r.userId));
  const byUser = new Map<string, { entityIds: string[]; names: string[]; isKindWide: boolean }>();

  for (const userId of kindWide) {
    byUser.set(userId, {
      entityIds: entityIds.slice(),
      names: entities.map((e) => e.name),
      isKindWide: true,
    });
  }

  for (const row of editorRows) {
    if (kindWide.has(row.userId)) continue;
    const cur = byUser.get(row.userId) || { entityIds: [], names: [], isKindWide: false };
    cur.entityIds.push(row.entityId);
    const n = nameById.get(row.entityId);
    if (n && !cur.names.includes(n)) cur.names.push(n);
    byUser.set(row.userId, cur);
  }

  const userIds = [...byUser.keys()];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, fullName: true, email: true },
      })
    : [];
  const userById = new Map(users.map((u) => [u.id, u]));

  const items = userIds
    .map((userId) => {
      const u = userById.get(userId);
      const agg = byUser.get(userId)!;
      return {
        userId,
        fullName: u?.fullName ?? null,
        email: u?.email ?? null,
        isKindWide: agg.isKindWide,
        managedCount: agg.isKindWide ? totalCount : agg.entityIds.length,
        managedEntityIds: agg.entityIds,
        managedNames: agg.isKindWide ? [] : agg.names.sort((a, b) => a.localeCompare(b)),
      };
    })
    .sort((a, b) => (a.fullName || a.email || a.userId).localeCompare(b.fullName || b.email || b.userId));

  return res.json({
    items,
    totalEntityCount: totalCount,
    canManageEditors: canManageCatalogueGlobally(req.user?.globalRole),
  });
});

/** NG-759-P17 — grant kind-wide manager (All products/services). */
router.put('/editors/kind/:kindPlural/users/:userId', authenticateToken, async (req: any, res: any) => {
  const kind = parseKindPluralParam(String(req.params.kindPlural));
  if (!kind) return res.status(400).json({ error: 'kind must be products or services' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const userId = String(req.params.userId);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return res.status(404).json({ error: 'User not found' });

  const type = kindToEntityType(kind);
  await prisma.catalogueKindManager.upsert({
    where: { userId_kind: { userId, kind: type } },
    create: { userId, kind: type },
    update: {},
  });
  return res.status(204).send();
});

/** Remove kind-wide grant + all entity editors for that kind. */
router.delete('/editors/by-user/:userId', authenticateToken, async (req: any, res: any) => {
  const kind = parseKindQuery(req.query.kind);
  if (!kind || kind === 'component') {
    return res.status(400).json({ error: 'kind must be product or service' });
  }
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const userId = String(req.params.userId);
  const type = kindToEntityType(kind);
  const entities = await prisma.catalogueEntity.findMany({
    where: { type },
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.catalogueKindManager.deleteMany({ where: { userId, kind: type } });
    if (entities.length) {
      await tx.catalogueEditor.deleteMany({
        where: { userId, entityId: { in: entities.map((e) => e.id) } },
      });
    }
  });
  return res.status(204).send();
});

router.get('/:kindPlural/:id/editors', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const entityId = String(req.params.id);
  const entity = await findCatalogueEntity(kind, entityId);
  if (!entity) return res.status(404).json({ error: 'Not found' });

  const [rows, kindWide] = await Promise.all([
    prisma.catalogueEditor.findMany({
      where: { entityId },
      select: { userId: true },
    }),
    kind === 'component'
      ? Promise.resolve([] as Array<{ userId: string }>)
      : prisma.catalogueKindManager.findMany({
          where: { kind: kindToEntityType(kind) },
          select: { userId: true },
        }),
  ]);

  const userIds = [...new Set([...rows.map((r) => r.userId), ...kindWide.map((r) => r.userId)])];
  const kindWideSet = new Set(kindWide.map((r) => r.userId));
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, fullName: true, email: true },
      })
    : [];

  return res.json({
    items: users.map((u) => ({
      userId: u.id,
      fullName: u.fullName,
      email: u.email,
      isKindWide: kindWideSet.has(u.id),
    })),
    canManageEditors: canManageCatalogueGlobally(req.user?.globalRole),
  });
});

router.put('/:kindPlural/:id/editors/:userId', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const entityId = String(req.params.id);
  const userId = String(req.params.userId);
  if (!(await findCatalogueEntity(kind, entityId))) return res.status(404).json({ error: 'Not found' });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return res.status(404).json({ error: 'User not found' });

  await prisma.catalogueEditor.upsert({
    where: { entityId_userId: { entityId, userId } },
    create: { entityId, userId },
    update: {},
  });
  return res.status(204).send();
});

router.delete('/:kindPlural/:id/editors/:userId', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  await prisma.catalogueEditor.deleteMany({
    where: { entityId: String(req.params.id), userId: String(req.params.userId) },
  });
  return res.status(204).send();
});

export default router;
