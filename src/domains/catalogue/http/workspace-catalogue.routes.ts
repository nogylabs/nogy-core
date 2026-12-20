import {directorySelect} from './organisations.routes.js';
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
router.route('/:workspaceId/catalogue/organisations')
 .all(authenticateToken,async(req:any,res,next)=>{
   try{
    const id=String(req.params.workspaceId);
    await assertCan(req.user.userId,req.user.globalRole,id,'CONFIGURE_WORKSPACE',{directResource:true});
    const w=await prisma.workspace.findFirst({where:{id,type:{in:['SERVICE_DESK','DOCUMENTATION']}},select:{id:true,organisationScope:true}});
    if(!w)return res.sendStatus(404);
    next();
   }catch(e){if(!sendAuthz(res,e))next(e)}
 })
 .get(async(req,res,next)=>{
   try{
    const workspaceId=String(req.params.workspaceId);
    const w=await prisma.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{organisationScope:true,updatedAt:true,organisationLinks:{select:{organizationId:true}}}});
    const orgs=await prisma.customerOrganization.findMany({where:{catalogueKey:{not:null},disabledAt:null},select:directorySelect,orderBy:{name:'asc'}});
    const stored=w.organisationLinks.map(l=>l.organizationId);
    const mode=w.organisationScope==='ALL'?'ALL':'SELECTED';
    const ids=mode==='ALL'?orgs.filter(o=>!stored.includes(o.id)).map(o=>o.id):stored;
    const revision=String(w.updatedAt.getTime());
    res.setHeader('ETag', revision);
    res.json({mode:'SELECTED',ids,revision,orgs:orgs.map(o=>({...o,members:ids.includes(o.id)?o.members:[]}))});
   }catch(e){next(e)}
 })
 .put(async(req,res,next)=>{
  try{
   const {mode,ids}=req.body,workspaceId=String(req.params.workspaceId);
   if(!['ALL','SELECTED'].includes(mode)||!Array.isArray(ids)||!ids.every(i=>typeof i==='string'))return res.sendStatus(422);
   const ifMatch=req.get('If-Match');
   const saved=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id=${workspaceId} FOR UPDATE`;
    const current=await tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{updatedAt:true}});
    const revision=String(current.updatedAt.getTime());
    if(!ifMatch || ifMatch!==revision)return {ok:false as const, reason:'stale' as const, revision};
    const all=await tx.customerOrganization.findMany({where:{catalogueKey:{not:null}},select:{id:true,name:true}});
    if(ids.some(id=>!all.some(o=>o.id===id)))return {ok:false as const, reason:'invalid' as const, revision};
    const attached=mode==='ALL'?all.filter(o=>!ids.includes(o.id)).map(o=>o.id):ids;
    const updated=await tx.workspace.update({where:{id:workspaceId},data:{updatedAt:new Date(Math.max(Date.now(),current.updatedAt.getTime()+1)),organisationScope:'SELECTED',organisationLinks:{deleteMany:{},create:attached.map(organizationId=>({organizationId}))}},select:{updatedAt:true}});
    const portals=await tx.workspacePortal.findMany({where:{workspaceId,type:{in:['SERVICE_DESK','DOCUMENTATION']},archivedAt:null},select:{id:true}});
    for(const portal of portals){
      const data=all.filter(o=>attached.includes(o.id)).map(o=>({organizationId:o.id,portalId:portal.id,brandName:o.name}));
      if(data.length)await tx.organizationPortal.createMany({data,skipDuplicates:true});
    }
    return {ok:true as const, revision:String(updated.updatedAt.getTime())};
   });
   if(!saved.ok){
     res.status(409).json({saved:false, reason:saved.reason, revision:saved.revision});
     return;
   }
   res.setHeader('ETag', saved.revision);
   res.status(200).json({saved:true, revision:saved.revision});
  }catch(e){next(e)}
 });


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
