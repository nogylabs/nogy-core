import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { assertCan, assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { countCatalogueActivitiesInWorkspace } from '../services/catalogue-activity-counts.service.js';
import {
  attachEntityToWorkspace,
  detachEntityFromWorkspace,
  findCatalogueEntity,
  listWorkspaceEntities,
  loadWorkspaceComponentAvailability,
  type ComponentSource,
} from '../services/catalogue-entity.repository.js';
import {
  listCatalogueFieldOptions,
  type CatalogueFieldSource,
} from '../services/catalogue-field-options.service.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, error: err.message });
    return true;
  }
  return false;
}

function sourceLabel(sources: Set<ComponentSource>): string {
  if (sources.size > 1) return 'Multiple';
  if (sources.has('direct')) return 'Direct';
  if (sources.has('product')) return 'Product';
  if (sources.has('service')) return 'Service';
  return 'Direct';
}

router.get('/:workspaceId/catalogue/products', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    const rows = await listWorkspaceEntities(workspaceId, 'PRODUCT');
    const activityCounts = await Promise.all(
      rows.map((r) =>
        countCatalogueActivitiesInWorkspace({
          entityKind: 'product',
          entityId: r.entityId,
          workspaceId,
        }),
      ),
    );
    return res.json({
      items: rows.map((r, idx) => ({
        productId: r.entityId,
        attachedAt: r.attachedAt,
        product: {
          id: r.entity.id,
          name: r.entity.name,
          description: r.entity.description,
          archivedAt: r.entity.archivedAt,
          ownerUserId: r.entity.ownerUserId,
          owner: r.entity.owner || null,
        },
        activityCount: activityCounts[idx],
      })),
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.get('/:workspaceId/catalogue/services', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    const rows = await listWorkspaceEntities(workspaceId, 'SERVICE');
    const activityCounts = await Promise.all(
      rows.map((r) =>
        countCatalogueActivitiesInWorkspace({
          entityKind: 'service',
          entityId: r.entityId,
          workspaceId,
        }),
      ),
    );
    return res.json({
      items: rows.map((r, idx) => ({
        serviceId: r.entityId,
        attachedAt: r.attachedAt,
        service: {
          id: r.entity.id,
          name: r.entity.name,
          description: r.entity.description,
          archivedAt: r.entity.archivedAt,
          ownerUserId: r.entity.ownerUserId,
          owner: r.entity.owner || null,
        },
        activityCount: activityCounts[idx],
      })),
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.put('/:workspaceId/catalogue/products/:productId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const productId = String(req.params.productId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const product = await findCatalogueEntity('product', productId);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    if (product.archivedAt) return res.status(409).json({ error: 'Cannot attach archived product' });
    await attachEntityToWorkspace(workspaceId, productId);
    return res.status(204).send();
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.delete('/:workspaceId/catalogue/products/:productId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const productId = String(req.params.productId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const impactedActivityCount = await countCatalogueActivitiesInWorkspace({
      entityKind: 'product',
      entityId: productId,
      workspaceId,
    });
    const count = await detachEntityFromWorkspace(workspaceId, productId);
    return res.json({
      detached: count > 0,
      impactedActivityCount,
      note: 'Historical activity references are preserved; global product is not deleted',
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.put('/:workspaceId/catalogue/services/:serviceId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const serviceId = String(req.params.serviceId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const service = await findCatalogueEntity('service', serviceId);
    if (!service) return res.status(404).json({ error: 'Service not found' });
    if (service.archivedAt) return res.status(409).json({ error: 'Cannot attach archived service' });
    await attachEntityToWorkspace(workspaceId, serviceId);
    return res.status(204).send();
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.delete('/:workspaceId/catalogue/services/:serviceId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const serviceId = String(req.params.serviceId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const impactedActivityCount = await countCatalogueActivitiesInWorkspace({
      entityKind: 'service',
      entityId: serviceId,
      workspaceId,
    });
    const count = await detachEntityFromWorkspace(workspaceId, serviceId);
    return res.json({
      detached: count > 0,
      impactedActivityCount,
      note: 'Historical activity references are preserved; global service is not deleted',
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.get('/:workspaceId/catalogue/components', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    const { sourcesById, directById } = await loadWorkspaceComponentAvailability(workspaceId);
    const ids = [...sourcesById.keys()];
    const components = ids.length
      ? await prisma.catalogueEntity.findMany({
          where: { id: { in: ids }, type: 'COMPONENT', archivedAt: null },
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            description: true,
            archivedAt: true,
            ownerUserId: true,
            owner: { select: { id: true, fullName: true, email: true } },
          },
        })
      : [];
    const activityCounts = await Promise.all(
      components.map((c) =>
        countCatalogueActivitiesInWorkspace({
          entityKind: 'component',
          entityId: c.id,
          workspaceId,
        }),
      ),
    );
    return res.json({
      items: components.map((c, idx) => {
        const sources = sourcesById.get(c.id) || new Set<ComponentSource>();
        return {
          componentId: c.id,
          attachedAt: directById.get(c.id) || null,
          component: c,
          sources: [...sources],
          source: sourceLabel(sources),
          canRemoveDirect: sources.has('direct'),
          remainsViaInheritance: sources.has('product') || sources.has('service'),
          activityCount: activityCounts[idx],
        };
      }),
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.put('/:workspaceId/catalogue/components/:componentId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const componentId = String(req.params.componentId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const component = await findCatalogueEntity('component', componentId);
    if (!component) return res.status(404).json({ error: 'Component not found' });
    if (component.archivedAt) return res.status(409).json({ error: 'Cannot attach archived component' });
    await attachEntityToWorkspace(workspaceId, componentId);
    return res.status(204).send();
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.delete('/:workspaceId/catalogue/components/:componentId', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const componentId = String(req.params.componentId);
    await assertCan(req.user.userId, req.user.globalRole, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    const { sourcesById } = await loadWorkspaceComponentAvailability(workspaceId);
    const sources = sourcesById.get(componentId) || new Set<ComponentSource>();
    if (!sources.has('direct')) {
      return res.status(409).json({
        error:
          'Component is only available via Product/Service inheritance and cannot be removed independently',
        sources: [...sources],
      });
    }
    const impactedActivityCount = await countCatalogueActivitiesInWorkspace({
      entityKind: 'component',
      entityId: componentId,
      workspaceId,
    });
    const count = await detachEntityFromWorkspace(workspaceId, componentId);
    const remainsViaInheritance = sources.has('product') || sources.has('service');
    return res.json({
      detached: count > 0,
      impactedActivityCount,
      remainsViaInheritance,
      note: remainsViaInheritance
        ? 'Direct association removed; component remains available via Product/Service inheritance'
        : 'Historical activity references are preserved; global component is not deleted',
    });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

router.get('/:workspaceId/catalogue/field-options', authenticateToken, async (req: any, res: any) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    await assertWorkspaceReadable(req.user.userId, req.user.globalRole, workspaceId);
    const sourceRaw = typeof req.query.source === 'string' ? req.query.source : '';
    const allowed: CatalogueFieldSource[] = ['product', 'service', 'component', 'productVersion'];
    if (!allowed.includes(sourceRaw as CatalogueFieldSource)) {
      return res.status(400).json({ error: 'source must be product|service|component|productVersion' });
    }
    const parseCsv = (v: unknown) =>
      typeof v === 'string' && v.trim()
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    const items = await listCatalogueFieldOptions({
      workspaceId,
      source: sourceRaw as CatalogueFieldSource,
      productIds: parseCsv(req.query.productIds),
      serviceIds: parseCsv(req.query.serviceIds),
    });
    return res.json({ items, source: sourceRaw });
  } catch (err) {
    if (sendAuthz(res, err)) return;
    throw err;
  }
});

export default router;
