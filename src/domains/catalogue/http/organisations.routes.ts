import {listDiscoverableWorkspaceIds} from '../../../platform/authz/workspace-authz.service.js';
import sharp from 'sharp';
import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { canManageCatalogueGlobally } from '../core/catalogue-authz.js';

const router=Router();
router.use(authenticateToken,(req:any,res,next)=>{
 if(!canManageCatalogueGlobally(req.user.globalRole))return res.sendStatus(403);
 next();
});

export const directorySelect={
 id:true,name:true,disabledAt:true,
 members:{where:{revokedAt:null},select:{contact:{select:{id:true,email:true,verifiedAt:true,linkedUserId:true}}}}
} as const;
router.get('/',async(_req,res,next)=>{
 try{res.json(await prisma.customerOrganization.findMany({where:{catalogueKey:{not:null}},select:directorySelect,orderBy:{name:'asc'}}))}catch(e){next(e)}
});
router.get('/:id/activities',async(req:any,res,next)=>{
 try{
  const allowed=await listDiscoverableWorkspaceIds(req.user.userId,req.user.globalRole);
  const where={workspaceId:{in:allowed},archivedAt:null,deletedAt:null,
    serviceRequest:{audience:{organizationId:String(req.params.id),organization:{catalogueKey:{not:null}}}}};
  const page=Math.max(0,Math.min(100000,Number.parseInt(String(req.query.page),10)||0));
  const [total,items]=await prisma.$transaction([
    prisma.activity.count({where}),
    prisma.activity.findMany({where,select:{workspaceId:true,key:true,summary:true,currentStatus:{select:{name:true}}},
      orderBy:[{updatedAt:'desc'},{id:'asc'}],skip:page*20,take:20})
  ],{isolationLevel:'RepeatableRead'});
  res.json({total,items});
 }catch(e){next(e)}
});
router.post('/',async(req,res,next)=>{
 const {id,action}=req.body;
 const name=String(req.body.name||'').trim().replace(/\s+/g,' ');
 const normalizedName=name.toLowerCase();
 try{
  if(action==='create'||action==='rename'){
   if(!name||name.length>120)return res.status(422).json({error:'Enter a name up to 120 characters.'});
   const data={name,normalizedName,catalogueKey:normalizedName};
   if(action==='create')return res.json(await prisma.$transaction(async tx=>{
     const org=await tx.customerOrganization.create({data,select:{id:true}});
     const sites=await tx.workspacePortal.findMany({where:{archivedAt:null,type:'SERVICE_DESK',workspace:{organisationScope:'ALL'}},select:{id:true}});
     if(sites.length)await tx.organizationPortal.createMany({data:sites.map(p=>({portalId:p.id,organizationId:org.id,brandName:name})),skipDuplicates:true});
     return org;
   }));
   if(typeof id!=='string')return res.sendStatus(400);
   return res.json(await prisma.customerOrganization.updateMany({where:{id,catalogueKey:{not:null}},data}));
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
  if(action!=='add'&&action!=='remove')return res.sendStatus(400);
  const email=String(req.body.email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return res.status(422).json({error:'Enter a valid customer email.'});
  await prisma.$transaction(async tx=>{
    if(action==='remove'){
      await tx.organizationMember.updateMany({where:{organizationId:id,contact:{email}},data:{revokedAt:new Date()}});return;
    }
    const contact=await tx.portalContact.upsert({where:{email},create:{email},update:{}});
    const data={organizationId:id,contactId:contact.id};
    await tx.organizationMember.upsert({where:{organizationId_contactId:data},create:data,update:{revokedAt:null}});
  });
  res.json({saved:true});
 }catch(e){if((e as {code?:string}).code==='P2002')return res.status(409).json({error:'Organisation name already in use.'});next(e)}
});
export default router;
