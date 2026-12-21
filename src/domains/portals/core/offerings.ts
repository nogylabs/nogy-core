import { Prisma } from '@prisma/client';
import { invalid, text } from './validation.js';
import { liveArticles } from './documentation-reader.js';
import { isEligibleDeskUser } from './desk-staff.js';

type Tx=Prisma.TransactionClient;
const list=(v:unknown):string[]=>Array.isArray(v)?[...new Set(v.map(x=>text(x,'selection')))]:[];
const attached=(wid:string)=>({archivedAt:null,workspaces:{some:{workspaceId:wid}}});
const activeVersions={archivedAt:null,status:{not:'ARCHIVED' as const}};
export async function saveOffering(tx:Tx,wid:string,pid:string,v:Record<string,unknown>){
  const type=await tx.portalRequestType.findFirst({where:{portalId:pid,id:text(v.requestTypeId,'request type')}});
  const primary=await tx.catalogueEntity.findFirst({where:{id:text(v.entityId,'product or service'),...attached(wid),type:{in:['PRODUCT','SERVICE']}}});
  if(!type || !primary)invalid('Select an attached product or service and a request type');
  let relatedEntityId:string|null=null;
  if(v.relatedEntityId){
    const related=await tx.catalogueEntity.findFirst({where:{id:text(v.relatedEntityId,'service'),...attached(wid),type:'SERVICE',relationsTo:{some:{sourceEntityId:primary.id,relationshipType:'PRODUCT_SERVICE'}}}});
    if(primary.type!=='PRODUCT'||!related)invalid('Choose a service linked to the selected product and workspace');
    relatedEntityId=related.id;
  }
  const audienceIds=list(v.audiences);
  const audienceCount=await tx.organizationPortal.count({where:{portalId:pid,id:{in:audienceIds},enabled:true}});
  if(audienceCount!==audienceIds.length || (!audienceIds.length&&v.enabled!==false))invalid('Select the organisations entitled to this offering');
  const versions=list(v.versions),components=list(v.components);
  if(await tx.productVersion.count({where:{id:{in:versions},productEntityId:primary.id,...activeVersions}})!==versions.length)invalid('Choose versions of the selected product');
  const componentScope={...attached(wid),type:'COMPONENT' as const,relationsTo:{some:{sourceEntityId:primary.id,relationshipType:primary.type==='PRODUCT'?'PRODUCT_COMPONENT' as const:'SERVICE_COMPONENT' as const}}};
  if(await tx.catalogueEntity.count({where:{...componentScope,id:{in:components},...(relatedEntityId?{AND:{relationsTo:{some:{sourceEntityId:relatedEntityId,relationshipType:'SERVICE_COMPONENT'}}}}:{})}})!==components.length)invalid('Components must belong to the selected offering');
  const defaultAgentId=v.defaultAgentId?text(v.defaultAgentId,'agent'):null;
  if(defaultAgentId && !(await isEligibleDeskUser(defaultAgentId,wid,'ASSIGNABLE_USER')))invalid('Choose an assignable workspace member');
  const data={portalId:pid,name:text(v.name,'customer label'),description:text(v.description,'customer description',800),enabled:v.enabled!==false,relatedEntityId,defaultAgentId};
  const o=await tx.portalOffering.upsert({where:{requestTypeId_entityId:{requestTypeId:type.id,entityId:primary.id}},create:{...data,entityId:primary.id,requestTypeId:type.id},update:data});
  await tx.portalOfferingAudience.deleteMany({where:{offeringId:o.id,organizationPortalId:{notIn:audienceIds}}});
  await tx.portalOfferingAudience.createMany({data:audienceIds.map(organizationPortalId=>({offeringId:o.id,organizationPortalId})),skipDuplicates:true});
  await tx.portalOfferingChoice.deleteMany({where:{offeringId:o.id,OR:[{versionId:{not:null,notIn:versions}},{componentId:{not:null,notIn:components}}]}});
  await tx.portalOfferingChoice.createMany({data:[...versions.map(versionId=>({offeringId:o.id,versionId})),...components.map(componentId=>({offeringId:o.id,componentId}))],skipDuplicates:true});
  const guides=list(v.guides),issue=v.issue?text(v.issue,'known issue article'):null;
  if(guides.length>3 || (issue&&guides.includes(issue)))invalid('Select up to three guides and one different known issue');
  const approved=await liveArticles(tx,wid,pid);
  if([...guides,...(issue?[issue]:[])].some(id=>!approved.some(a=>a.id===id)))invalid('Select released help articles from this support portal');
  await tx.portalOfferingHelp.deleteMany({where:{offeringId:o.id}});
  if(guides.length)await tx.portalOfferingHelp.createMany({data:guides.map(publicationId=>({offeringId:o.id,publicationId,kind:'GUIDE'}))});
  if(issue){
    const startsAt=new Date(String(v.startsAt)),endsAt=new Date(String(v.endsAt));
    if(!(startsAt<endsAt))invalid('Choose a valid start and end time for the advisory');
    await tx.portalOfferingHelp.create({data:{offeringId:o.id,publicationId:issue,kind:'KNOWN_ISSUE',startsAt,endsAt}});
  }
}
export async function customerOfferings(tx:Tx,wid:string,pid:string,oid:string){
  const now=new Date(),articles=await liveArticles(tx,wid,pid);
  const rows=await tx.portalOffering.findMany({where:{portalId:pid,enabled:true,audiences:{some:{organizationPortalId:oid}},entity:attached(wid),OR:[{relatedEntityId:null},{relatedEntity:attached(wid)}]},
    include:{entity:{select:{id:true,type:true,name:true}},relatedEntity:{select:{id:true,name:true,relationsTo:{select:{sourceEntityId:true,relationshipType:true}}}},
      choices:{include:{version:true,component:{include:{workspaces:{where:{workspaceId:wid}},relationsTo:true}}}},help:{where:{OR:[{kind:'GUIDE'},{kind:'KNOWN_ISSUE',startsAt:{lte:now},endsAt:{gt:now}}]}}}});
  return rows.filter(o=>!o.relatedEntity || o.relatedEntity.relationsTo.some(x=>x.sourceEntityId===o.entityId&&x.relationshipType==='PRODUCT_SERVICE')).map(o=>({
    id:o.id,typeId:o.requestTypeId,name:o.name,description:o.description,defaultAgentId:o.defaultAgentId,
    entityName:o.entity.name,serviceName:o.relatedEntity?.name || null,
    choices:o.choices.flatMap(c=>{
      if(c.version && !c.version.archivedAt && c.version.status!=='ARCHIVED' && c.version.productEntityId===o.entityId)return [{key:c.id,name:c.version.name,kind:'Version'}];
      const e=c.component;
      if(e && !e.archivedAt && e.workspaces.length && e.relationsTo.some(r=>r.sourceEntityId===o.entityId) && (!o.relatedEntityId || e.relationsTo.some(r=>r.sourceEntityId===o.relatedEntityId)))return [{key:c.id,name:e.name,kind:'Component'}];
      return [];
    }),help:o.help.flatMap(link=>{const a=articles.find(a=>a.id===link.publicationId);return a?[{slug:a.slug,title:a.title,kind:link.kind}]:[];})
  }));
}
