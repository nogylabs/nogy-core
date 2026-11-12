import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertCan } from '../../../platform/authz/workspace-authz.service.js';
import {
  canEditCatalogueEntity,
  canManageCatalogueGlobally,
  type CatalogueEntityKind,
} from '../core/catalogue-authz.js';
import { displayCatalogueName, normalizeCatalogueName } from '../core/catalogue-names.js';
import { getCatalogueActivityCountsForIds } from '../services/catalogue-activity-counts.service.js';
import {
  attachEntityToWorkspace,
  createCatalogueEntity,
  findCatalogueEntity,
  listCatalogueEntities,
  loadRelationCounts,
  loadRelationshipIds,
} from '../services/catalogue-entity.repository.js';

const router = Router();

type Kind = CatalogueEntityKind;

function parseKind(raw: string): Kind | null {
  if (raw === 'products') return 'product';
  if (raw === 'services') return 'service';
  if (raw === 'components') return 'component';
  return null;
}

function plural(kind: Kind): string {
  return kind === 'product' ? 'products' : kind === 'service' ? 'services' : 'components';
}

function mapOwner(row: any) {
  const o = row.owner;
  if (!o) return null;
  return { id: o.id, fullName: o.fullName ?? null, email: o.email ?? null };
}

function mapEntity(row: any, kind: Kind, capabilities: { canEdit: boolean; canManageEditors: boolean }) {
  const seedKey = typeof row.seedKey === 'string' && row.seedKey.length > 0 ? row.seedKey : null;
  return {
    id: row.id,
    type: kind,
    name: row.name,
    description: row.description,
    ownerUserId: row.ownerUserId ?? null,
    owner: mapOwner(row),
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    /** NG-759-P14 — sample provenance (immutable key; display as Example data) */
    seedKey,
    isSample: seedKey != null,
    capabilities,
  };
}

async function associateEntityToWorkspaces(params: {
  entityId: string;
  workspaceIds: string[];
  userId: string;
  globalRole?: string;
}): Promise<{ associated: string[]; failed: Array<{ workspaceId: string; error: string }> }> {
  const associated: string[] = [];
  const failed: Array<{ workspaceId: string; error: string }> = [];
  for (const workspaceId of params.workspaceIds) {
    try {
      await assertCan(params.userId, params.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
        directResource: true,
      });
      await attachEntityToWorkspace(workspaceId, params.entityId);
      associated.push(workspaceId);
    } catch (err: any) {
      const msg =
        err instanceof WorkspaceAuthzError
          ? err.message
          : typeof err?.message === 'string'
            ? err.message
            : 'Association failed';
      failed.push({ workspaceId, error: msg });
    }
  }
  return { associated, failed };
}

async function loadAssociatedWorkspaces(entityId: string, relationships: Record<string, string[]>) {
  const direct = await prisma.catalogueWorkspace.findMany({
    where: { entityId },
    include: { workspace: { select: { id: true, name: true, slug: true } } },
  });
  const relatedIds = [
    ...(relationships.products || []),
    ...(relationships.services || []),
  ];
  const viaRelated = relatedIds.length
    ? await prisma.catalogueWorkspace.findMany({
        where: { entityId: { in: relatedIds } },
        include: { workspace: { select: { id: true, name: true, slug: true } } },
      })
    : [];
  const map = new Map<string, { id: string; name: string; slug: string }>();
  for (const r of [...direct, ...viaRelated]) {
    map.set(r.workspace.id, { id: r.workspace.id, name: r.workspace.name, slug: r.workspace.slug });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** GET /api/catalogue/{products|services|components} */
router.get('/:kindPlural', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : 'active';
  const ownerUserId =
    typeof req.query.ownerUserId === 'string' && req.query.ownerUserId.trim()
      ? req.query.ownerUserId.trim()
      : undefined;
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;

  const whereExtra: any = {};
  if (status === 'active') whereExtra.archivedAt = null;
  else if (status === 'archived') whereExtra.archivedAt = { not: null };
  if (ownerUserId) whereExtra.ownerUserId = ownerUserId;
  if (q) {
    whereExtra.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
    ];
  }

  const rows = await listCatalogueEntities({ kind, whereExtra, pageSize, cursor });
  const hasMore = rows.length > pageSize;
  const pageRows = rows.slice(0, pageSize);
  const ids = pageRows.map((r) => r.id);

  const [relationCountsById, activityCountsById] = await Promise.all([
    loadRelationCounts(kind, ids),
    getCatalogueActivityCountsForIds({ entityKind: kind, entityIds: ids }),
  ]);

  const items = pageRows.map((r) => ({
    ...mapEntity(r, kind, { canEdit: false, canManageEditors: false }),
    relationCounts: relationCountsById.get(r.id) || { products: 0, services: 0, components: 0 },
    activityCounts: activityCountsById.get(r.id) || {
      total: 0,
      open: 0,
      completed: 0,
      bindingReady: false,
    },
  }));
  const nextCursor = hasMore ? items[items.length - 1]?.id : null;
  return res.json({ items, nextCursor, pageSize, kind: plural(kind) });
});

/** POST /api/catalogue/{kind} — Admin/System Admin only */
router.post('/:kindPlural', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const nameRaw = typeof req.body?.name === 'string' ? req.body.name : '';
  const name = displayCatalogueName(nameRaw);
  const nameNormalized = normalizeCatalogueName(nameRaw);
  if (!nameNormalized) return res.status(400).json({ error: 'Name is required' });

  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  const ownerUserId =
    typeof req.body?.ownerUserId === 'string' && req.body.ownerUserId ? req.body.ownerUserId : null;
  const workspaceIds: string[] = Array.isArray(req.body?.workspaceIds)
    ? [
        ...new Set(
          (req.body.workspaceIds as unknown[])
            .map((id) => String(id || '').trim())
            .filter((id): id is string => Boolean(id)),
        ),
      ]
    : [];

  try {
    const created = await createCatalogueEntity({
      kind,
      name,
      nameNormalized,
      description,
      ownerUserId,
      createdByUserId: req.user.userId ?? req.user.id,
    });
    const association =
      workspaceIds.length > 0
        ? await associateEntityToWorkspaces({
            entityId: created.id,
            workspaceIds,
            userId: req.user.userId ?? req.user.id,
            globalRole: req.user?.globalRole,
          })
        : { associated: [] as string[], failed: [] as Array<{ workspaceId: string; error: string }> };

    return res.status(201).json({
      ...mapEntity(created, kind, { canEdit: true, canManageEditors: true }),
      workspaceAssociation: association,
    });
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'Name already exists' });
    throw e;
  }
});

/** GET /api/catalogue/{kind}/:id */
router.get('/:kindPlural/:id', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const entity = await findCatalogueEntity(kind, String(req.params.id));
  if (!entity) return res.status(404).json({ error: 'Not found' });

  const global = canManageCatalogueGlobally(req.user?.globalRole);
  const canEdit = await canEditCatalogueEntity(
    kind,
    entity.id,
    req.user.userId ?? req.user.id,
    req.user?.globalRole,
  );
  const relationships = await loadRelationshipIds(kind, entity.id);
  const workspaces = await loadAssociatedWorkspaces(entity.id, relationships);

  return res.json({
    ...mapEntity(entity, kind, { canEdit, canManageEditors: global }),
    relationships,
    workspaces,
  });
});

/** PATCH /api/catalogue/{kind}/:id — type is immutable */
router.patch('/:kindPlural/:id', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const entity = await findCatalogueEntity(kind, String(req.params.id));
  if (!entity) return res.status(404).json({ error: 'Not found' });

  const allowed = await canEditCatalogueEntity(
    kind,
    entity.id,
    req.user.userId ?? req.user.id,
    req.user?.globalRole,
  );
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });

  const data: any = {};
  if (typeof req.body?.name === 'string') {
    const name = displayCatalogueName(req.body.name);
    const nameNormalized = normalizeCatalogueName(req.body.name);
    if (!nameNormalized) return res.status(400).json({ error: 'Name is required' });
    data.name = name;
    data.nameNormalized = nameNormalized;
  }
  if (typeof req.body?.description === 'string') data.description = req.body.description;
  if (req.body?.ownerUserId === null) data.ownerUserId = null;
  else if (typeof req.body?.ownerUserId === 'string') data.ownerUserId = req.body.ownerUserId;

  try {
    const updated = await prisma.catalogueEntity.update({ where: { id: entity.id }, data });
    const global = canManageCatalogueGlobally(req.user?.globalRole);
    return res.json(mapEntity(updated, kind, { canEdit: true, canManageEditors: global }));
  } catch (e: any) {
    if (e?.code === 'P2002') return res.status(409).json({ error: 'Name already exists' });
    throw e;
  }
});

router.post('/:kindPlural/:id/archive', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const entity = await findCatalogueEntity(kind, String(req.params.id));
  if (!entity) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (entity.archivedAt) {
    return res.json(mapEntity(entity, kind, { canEdit: true, canManageEditors: true }));
  }
  const updated = await prisma.catalogueEntity.update({
    where: { id: entity.id },
    data: { archivedAt: new Date() },
  });
  return res.json(mapEntity(updated, kind, { canEdit: true, canManageEditors: true }));
});

router.post('/:kindPlural/:id/restore', authenticateToken, async (req: any, res: any) => {
  const kind = parseKind(String(req.params.kindPlural));
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const entity = await findCatalogueEntity(kind, String(req.params.id));
  if (!entity) return res.status(404).json({ error: 'Not found' });
  if (!canManageCatalogueGlobally(req.user?.globalRole)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const updated = await prisma.catalogueEntity.update({
    where: { id: entity.id },
    data: { archivedAt: null },
  });
  return res.json(mapEntity(updated, kind, { canEdit: true, canManageEditors: true }));
});

export default router;
