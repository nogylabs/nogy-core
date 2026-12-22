import {listDiscoverableWorkspaceIds} from '../../../platform/authz/workspace-authz.service.js';
import sharp from 'sharp';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { canManageCatalogueGlobally } from '../core/catalogue-authz.js';
import { listOrganisationCatalogue, organisationLinksForEntity, syncOrganisationCatalogueLinks } from '../core/organisation-catalogue-links.js';
import { RegistryError } from '../../portals/core/validation.js';

const router=Router();
router.use(authenticateToken);

function requireCatalogueAdmin(req:any,res:any,next:any){
  if(!canManageCatalogueGlobally(req.user.globalRole))return res.sendStatus(403);
  next();
}

export const directorySelect={
 id:true,name:true,description:true,ownerUserId:true,disabledAt:true,
 owner:{select:{id:true,fullName:true,email:true}},
 members:{where:{revokedAt:null},select:{contact:{select:{id:true,email:true,verifiedAt:true,linkedUserId:true}}}},
 catalogueLinks:{select:{entity:{select:{id:true,type:true,archivedAt:true}}}}
} as const;

function presentDirectory(org: {
  id: string;
  name: string;
  description: string;
  ownerUserId: string | null;
  disabledAt: Date | null;
  owner: { id: string; fullName: string | null; email: string | null } | null;
  members: unknown[];
  catalogueLinks: { entity: { id: string; type: string; archivedAt: Date | null } }[];
}) {
  const related = org.catalogueLinks.filter((row) => !row.entity.archivedAt && (row.entity.type === 'PRODUCT' || row.entity.type === 'SERVICE'));
  return {
    id: org.id,
    name: org.name,
    description: org.description,
    ownerUserId: org.ownerUserId,
    owner: org.owner,
    disabledAt: org.disabledAt,
    members: org.members,
    customerCount: org.members.length,
    relatedCount: related.length,
    productCount: related.filter((row) => row.entity.type === 'PRODUCT').length,
    serviceCount: related.filter((row) => row.entity.type === 'SERVICE').length,
  };
}

function readName(raw: unknown) {
  const name=String(raw||'').trim().replace(/\s+/g,' ');
  if(!name||name.length>120) throw Object.assign(new Error('Enter a name up to 120 characters.'),{status:422});
  return name;
}

function readDescription(raw: unknown) {
  const description=typeof raw==='string'?raw.trim():'';
  if(description.length>2000) throw Object.assign(new Error('Enter a description up to 2000 characters.'),{status:422});
  return description;
}

async function associateWorkspaces(organizationId: string, workspaceIds: unknown) {
  const ids=Array.isArray(workspaceIds)?[...new Set(workspaceIds.filter((id): id is string => typeof id==='string' && Boolean(id)))]:[];
  const associated: string[]=[];
  const failed: Array<{workspaceId:string;error:string}>=[];
  for (const workspaceId of ids) {
    const workspace=await prisma.workspace.findFirst({where:{id:workspaceId,lifecycleStatus:'ACTIVE'},select:{id:true}});
    if(!workspace){failed.push({workspaceId,error:'Workspace not found'});continue;}
    await prisma.workspaceOrganisation.upsert({
      where:{workspaceId_organizationId:{workspaceId,organizationId}},
      create:{workspaceId,organizationId},
      update:{},
    });
    associated.push(workspaceId);
  }
  return {associated,failed};
}

router.get('/',async(_req,res,next)=>{
 try{
  const orgs=await prisma.customerOrganization.findMany({where:{catalogueKey:{not:null}},select:directorySelect,orderBy:{name:'asc'}});
  const counts=await Promise.all(orgs.map(org=>Promise.all([
    prisma.activity.count({where:{archivedAt:null,deletedAt:null,serviceRequest:{audience:{organizationId:org.id}}}}),
    prisma.activity.count({where:{archivedAt:null,deletedAt:null,currentStatus:{category:{not:'DONE'}},serviceRequest:{audience:{organizationId:org.id}}}}),
  ])));
  res.json(orgs.map((org,index)=>({...presentDirectory(org),activityCount:counts[index][0],activityOpenCount:counts[index][1]})));
 }catch(e){next(e)}
});
router.get('/by-entity/:entityId',async(req,res,next)=>{
 try{res.json({organisations:(await organisationLinksForEntity(String(req.params.entityId))).map(row=>row.organization)})}catch(e){next(e)}
});
router.get('/:id',async(req,res,next)=>{
 try{res.json(await listOrganisationCatalogue(String(req.params.id)))}catch(e){
  if(e instanceof RegistryError)return res.status(e.status).json({error:e.message});
  next(e);
 }
});
router.put('/:id/links',async(req:any,res,next)=>{
 try{res.json(await syncOrganisationCatalogueLinks(String(req.params.id),req.body?.entityIds,req.user))}catch(e){
  if(e instanceof RegistryError)return res.status(e.status).json({error:e.message});
  next(e);
 }
});
router.get('/:id/activities',async(req:any,res,next)=>{
 try{
  const allowed=await listDiscoverableWorkspaceIds(req.user.userId,req.user.globalRole);
  const where={workspaceId:{in:allowed},archivedAt:null,deletedAt:null,
    serviceRequest:{audience:{organizationId:String(req.params.id),organization:{catalogueKey:{not:null}}}}};
  const page=Math.max(0,Math.min(100000,Number.parseInt(String(req.query.page),10)||0));
  const openWhere={...where,currentStatus:{category:{not:'DONE' as const}}};
  const completedWhere={...where,currentStatus:{category:'DONE' as const}};
  const [total,open,completed,items]=await prisma.$transaction([
    prisma.activity.count({where}),
    prisma.activity.count({where:openWhere}),
    prisma.activity.count({where:completedWhere}),
    prisma.activity.findMany({where,select:{id:true,workspaceId:true,key:true,summary:true,updatedAt:true,currentStatus:{select:{key:true,name:true,category:true}}},
      orderBy:[{updatedAt:'desc'},{id:'asc'}],skip:page*20,take:20})
  ],{isolationLevel:'RepeatableRead'});
  const recent=items.map((row)=>({
    id:row.id,
    key:row.key,
    summary:row.summary,
    statusKey:row.currentStatus?.key||'',
    statusCategory:row.currentStatus?.category||'',
    workspaceId:row.workspaceId,
    updatedAt:row.updatedAt.toISOString(),
    currentStatus:row.currentStatus,
  }));
  res.json({total,items:recent,bindingReady:true,counts:{total,open,completed},recent});
 }catch(e){next(e)}
});
router.post('/',requireCatalogueAdmin,async(req:any,res,next)=>{
 const {id,action}=req.body;
 try{
  if(action==='create'||action==='rename'){
   const name=readName(req.body.name);
   const normalizedName=name.toLowerCase();
   const description=readDescription(req.body.description);
   const ownerUserId=typeof req.body.ownerUserId==='string'&&req.body.ownerUserId?req.body.ownerUserId:null;
   if(ownerUserId && !await prisma.user.count({where:{id:ownerUserId,lifecycleStatus:'ACTIVE',isAccountEnabled:true}}))return res.status(422).json({error:'Choose an active account.'});
   if(action==='create'){
     const created=await prisma.$transaction(async tx=>{
       const org=await tx.customerOrganization.create({data:{name,normalizedName,catalogueKey:normalizedName,description,ownerUserId},select:{id:true}});
       const sites=await tx.workspacePortal.findMany({where:{archivedAt:null,type:'SERVICE_DESK',workspace:{organisationScope:'ALL'}},select:{id:true}});
       if(sites.length)await tx.organizationPortal.createMany({data:sites.map(p=>({portalId:p.id,organizationId:org.id,brandName:name})),skipDuplicates:true});
       return org;
     });
     const workspaceAssociation=await associateWorkspaces(created.id,req.body.workspaceIds);
     const entityIds=[...(Array.isArray(req.body.productIds)?req.body.productIds:[]),...(Array.isArray(req.body.serviceIds)?req.body.serviceIds:[])];
     if(entityIds.length) await syncOrganisationCatalogueLinks(created.id,entityIds,req.user);
     return res.json({...created,workspaceAssociation});
   }
   if(typeof id!=='string')return res.sendStatus(400);
   const updated=await prisma.customerOrganization.updateMany({where:{id,catalogueKey:{not:null}},data:{name,normalizedName,catalogueKey:normalizedName,description,ownerUserId}});
   if(!updated.count)return res.sendStatus(404);
   const entityIds=[...(Array.isArray(req.body.productIds)?req.body.productIds:[]),...(Array.isArray(req.body.serviceIds)?req.body.serviceIds:[])];
   if(Array.isArray(req.body.productIds)||Array.isArray(req.body.serviceIds)) await syncOrganisationCatalogueLinks(id,entityIds,req.user);
   return res.json({id,saved:true});
  }
  if(typeof id!=='string'||!await prisma.customerOrganization.count({where:{id,catalogueKey:{not:null}}}))return res.sendStatus(404);
  if(action==='logo'){
    const raw=req.body.logo;
    if(typeof raw!=='string'||raw.length>90000)return res.status(422).json({error:'Choose a small PNG or JPEG.'});
    let logoPng:Buffer|null=null;
    if(raw)try{
      const source=sharp(Buffer.from(raw,'base64'),{limitInputPixels:1024*1024,failOn:'warning'});
      if(!['png','jpeg'].includes((await source.metadata()).format||''))throw Error();
      logoPng=await source.resize({width:200,height:100,fit:'inside',withoutEnlargement:true}).png().toBuffer();
    }catch{return res.status(422).json({error:'Choose a PNG or JPEG up to one megapixel.'})}
    await prisma.customerOrganization.update({where:{id},data:{logoPng}});
    return res.json({saved:true});
  }
  if(action==='disable'||action==='restore')return res.json(await prisma.customerOrganization.update({where:{id},data:{disabledAt:action==='disable'?new Date():null},select:{id:true}}));
  return res.status(410).json({error:'Manage customers in Customers and access.'});
 }catch(e){
  if((e as {status?:number}).status===422)return res.status(422).json({error:(e as Error).message});
  if((e as {code?:string}).code==='P2002')return res.status(409).json({error:'Organisation name already in use.'});
  if(e instanceof RegistryError)return res.status(e.status).json({error:e.message});
  next(e);
 }
});
export default router;
