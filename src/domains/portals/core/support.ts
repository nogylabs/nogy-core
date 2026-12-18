import {selectedOrganisation} from './organisation-scope.js';
import { provisionServiceGoals } from '../../../platform/config/service-desk-sla-defaults.js';
import sharp from 'sharp';
import { customerOfferings,saveOffering } from './offerings.js';
import { enqueue } from './delivery.js';
import { createHash } from 'node:crypto';
import { Prisma, type ActivityStatus } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { change, read, type Actor } from './registry.js';
import { invalid, RegistryError, text } from './validation.js';
import type { HostPortal } from './identity.js';
import { beginClocks, clockEvent } from './service-clock.js';
import { liveArticles } from './publication.js';

type Tx=Prisma.TransactionClient;
type Input=Record<string,unknown>;
type Customer={contactId:string;grantId:string;email:string;hash:string};
const miss=()=>new RegistryError(404,'Service desk item unavailable');
const formFields={orderBy:{position:'asc' as const},include:{field:{select:{key:true,type:true,name:true}},options:{orderBy:{position:'asc' as const},include:{option:{select:{label:true}}}}}};
const formDetails={fields:formFields,activityType:{select:{key:true}}};
type Form=Prisma.ActivityFormGetPayload<{include:typeof formDetails}>;
const types=['TEXT','TEXTAREA','NUMBER','TOGGLE','DATE','SINGLE_SELECT','MULTI_SELECT'];
const forbiddenKeys=['REPORTER','CREATOR','ASSIGNEE','PRIORITY','STATUS','VERSION','PRODUCT','SERVICE','ORGANIZATION'];
const publicStatuses=['Open','In progress','Waiting for you','Resolved','Cancelled','In review'];
const defaults:Record<string,string>={TODO:'Open',OPEN:'Open',IN_PROGRESS:'In progress',WAITING_FOR_CUSTOMER:'Waiting for you',RESOLVED:'Resolved',DONE:'Resolved',CLOSED:'Resolved',CANCELLED:'Cancelled'};

function validForm(f:Form,wid:string) {
  return f.workspaceId===wid && f.status==='PUBLISHED' && f.access==='INTERNAL' && ['REQUEST','INCIDENT'].includes(f.activityType.key)
    && !!f.defaultCreatorUserId && f.fields.some(r=>r.field.key==='SUMMARY') && f.fields.every(r=>
      !forbiddenKeys.includes(r.field.key) && (['DESCRIPTION','SUMMARY'].includes(r.field.key) || types.includes(r.field.type)));
}
const formView=(form:Form)=>form.fields.map(f=>({key:f.id,label:f.label || f.field.name,help:f.helpText,required:f.required || f.field.key==='SUMMARY',
  type:f.field.key==='DESCRIPTION'?'TEXTAREA':f.field.key==='SUMMARY'?'TEXT':f.field.type,options:f.options.map(o=>({key:o.id,label:o.option.label}))}));
function sharing(value:unknown) {if(value!=='OWN'&&value!=='ORGANIZATION')invalid('Choose a request audience');return value;}
function slug(value:unknown){const s=text(value,'slug',70);if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s))invalid('Invalid request type slug');return s;}
const activeForm={status:'PUBLISHED' as const,access:'INTERNAL' as const};
type Edge = {id:string;from:ActivityStatus;to:ActivityStatus};
let workflow: {
  list(tx:Tx,wid:string,typeId:string):Promise<Edge[]>;
  apply(tx:Tx,activityId:string,contactId:string,edge:Edge):Promise<boolean>;
};
export function bindCustomerWorkflow(adapter:typeof workflow) { workflow=adapter; }
async function staffRoster(tx:Tx,wid:string) {
  const workspace=await tx.workspace.findUniqueOrThrow({where:{id:wid},select:{visibility:true,ownerUserId:true,parentId:true,memberships:{select:{userId:true}}}});
  const ids=new Set([workspace.ownerUserId,...workspace.memberships.map(m=>m.userId)]);
  let parent=workspace.parentId;
  const seen=new Set<string>();
  while(parent && !seen.has(parent)){
    seen.add(parent);
    const row:{ownerUserId:string;parentId:string|null}=await tx.workspace.findUniqueOrThrow({where:{id:parent},select:{ownerUserId:true,parentId:true}});
    ids.add(row.ownerUserId);parent=row.parentId;
  }
  const people=await tx.user.findMany({where:{id:{in:[...ids]},globalRole:{not:'CUSTOMER'}},select:{id:true,email:true,fullName:true}});
  return {visibility:workspace.visibility,people};
}
export async function staffSettings(wid:string,pid:string,actor:Actor){
  const portal=await read(wid,pid,actor);
  if(portal.type!=='SERVICE_DESK')throw miss();
  const [roster,review,organizations,forms,bindings,entities,offerings,policies,statuses]=await Promise.all([
    staffRoster(prisma,wid),prisma.portalStaffReview.findUnique({where:{workspaceId:wid}}),
    prisma.organizationPortal.findMany({where:{portalId:pid,organization:selectedOrganisation(wid)},include:{organization:{select:{id:true,name:true,members:{include:{contact:{select:{email:true}}}}}}},orderBy:{brandName:'asc'}}),
    prisma.activityForm.findMany({where:{workspaceId:wid,...activeForm},include:formDetails}),prisma.portalRequestType.findMany({where:{portalId:pid},orderBy:[{displayOrder:'asc'},{displayName:'asc'}],include:{form:{select:{activityTypeId:true}}}}),
    prisma.catalogueEntity.findMany({where:{archivedAt:null,workspaces:{some:{workspaceId:wid}}},select:{id:true,name:true,type:true,versions:{where:{archivedAt:null,status:{not:'ARCHIVED'}},select:{id:true,name:true}}}}),
    prisma.portalOffering.findMany({where:{portalId:pid},include:{audiences:true,choices:true,help:true}}),prisma.portalSlaPolicy.findMany({where:{portalId:pid},include:{field:{select:{name:true}}}}),
    prisma.activityStatus.findMany({select:{key:true,name:true}})]);
  const slaFields=await prisma.fieldDefinition.findMany({where:{type:'SLA'},select:{id:true,name:true}});
  const helpArticles=(await liveArticles(prisma,wid,pid)).map(a=>({id:a.id,title:a.title}));
  const transitionGroups = await Promise.all(bindings.map(async binding => ({
    bindingId:binding.id, name:binding.displayName, edges:(await workflow.list(prisma,wid,binding.form.activityTypeId))
      .map(edge=>({id:edge.id,from:edge.from.name,to:edge.to.name,enabled:binding.customerTransitionIds.includes(edge.id)}))
  })));
  const pending=await prisma.portalAccessRequest.findMany({where:{portalId:pid,status:'PENDING'},
    select:{contactId:true,requestedAt:true,contact:{select:{email:true}}},orderBy:{requestedAt:'asc'},take:100});
  return {pending,requireCustomerApproval:portal.requireCustomerApproval,transitionGroups,roster,review,organizations,slaFields,helpArticles,forms:forms.filter(f=>validForm(f,wid)).map(f=>({id:f.id,name:f.name,version:f.configVersion,fields:formView(f)})),bindings,entities,offerings,policies,statuses,defaults};
}
export function deskCommand(wid:string,pid:string,actor:Actor,match:string|undefined,v:Input) {
  return change(wid,pid,actor,match,'PORTAL_SERVICE_SETTINGS',async(tx,p)=>{
    if(p.type!=='SERVICE_DESK')throw miss();
    switch(v.action){
      case 'approvalMode': {
        if(typeof v.enabled!=='boolean')invalid('Select an approval mode');
        await tx.workspacePortal.update({where:{id:pid},data:{requireCustomerApproval:v.enabled}});
        break;
      }
      case 'reviewCustomer': {
        const contactId=text(v.contactId,'contact');
        if(v.decision!=='APPROVED' && v.decision!=='REJECTED')invalid('Select a decision');
        const updated=await tx.portalAccessRequest.updateMany({where:{portalId:pid,contactId,status:'PENDING'},
          data:{status:v.decision,decidedBy:actor.userId,decidedAt:new Date()}});
        if(!updated.count)throw new RegistryError(409,'This request has already been reviewed.');
        if(v.decision==='APPROVED'){
          await tx.portalGrant.create({data:{kind:'CUSTOMER',contactId,portalId:pid}});
        }
        break;
      }
      case 'suggestSlas': await provisionServiceGoals(tx,wid,{id:pid,actorId:actor.userId});break;
      case 'review':{
        const roster=await staffRoster(tx,wid);
        const current=roster.people.map(m=>m.id).sort();
        if(roster.visibility!=='PRIVATE')invalid('Use a private workspace for support requests');
        if(!Array.isArray(v.approvedIds) || JSON.stringify([...v.approvedIds].sort())!==JSON.stringify(current))invalid('Review the complete current staff list');
        if(!Array.isArray(v.agentIds) || v.agentIds.some(id=>!current.includes(id)))invalid('Choose agents from reviewed staff');
        const approvedIds=[...current];
        if(v.futureEmail){const u=await tx.user.findFirst({where:{email:text(v.futureEmail,'email').toLowerCase(),globalRole:{not:'CUSTOMER'},isAccountEnabled:true,lifecycleStatus:'ACTIVE'}});if(!u)invalid('Staff account not found');approvedIds.push(u.id);}
        const data={reviewerId:actor.userId,approvedIds,agentIds:v.agentIds as string[]};
        await tx.portalStaffReview.upsert({where:{workspaceId:wid},create:{workspaceId:wid,...data},update:data});break;
      }
      case 'organization':{
        if(await tx.workspace.count({where:{id:wid,organisationScope:{not:'LEGACY'}}}))invalid('Manage organisations in Products & Services');
        const name=text(v.name,'organisation name'),normalizedName=name.toLowerCase();
        const org=await tx.customerOrganization.upsert({where:{workspaceId_normalizedName:{workspaceId:wid,normalizedName}},create:{workspaceId:wid,normalizedName,name},update:{}});
        if(v.logo){
          const encoded=text(v.logo,'PNG or JPEG logo',90000);
          const bytes=Buffer.from(encoded,'base64');
          const img=sharp(bytes,{limitInputPixels:1024*1024,failOn:'warning'});
          try{
            const metadata=await img.metadata();
            if(!['png','jpeg'].includes(metadata.format || ''))invalid('Choose a PNG or JPEG logo');
            const png=await img.resize({width:200,height:100,fit:'inside',withoutEnlargement:true}).png().toBuffer();
            await tx.customerOrganization.update({where:{id:org.id},data:{logoPng:png}});
          }catch{invalid('Choose a valid PNG or JPEG logo up to one megapixel');}
        }
        const data={brandName:text(v.brandName || name,'brand name'),sharingDefault:sharing(v.visibility),enabled:v.enabled!==false};
        await tx.organizationPortal.upsert({where:{portalId_organizationId:{portalId:pid,organizationId:org.id}},create:{portalId:pid,organizationId:org.id,...data},update:data});break;
      }
      case 'organisationAudience':{
        const oid=text(v.audienceId,'organisation');
        const result=await tx.organizationPortal.updateMany({where:{id:oid,portalId:pid,organization:selectedOrganisation(wid)},data:{sharingDefault:sharing(v.visibility)}});
        if(!result.count)throw miss();
        break;
      }
      case 'archiveOrganization': {
        const result=await tx.organizationPortal.updateMany({where:{id:text(v.audienceId,'organisation'),portalId:pid},data:{enabled:false}});
        if(!result.count)throw miss();
        break;
      }
      case 'membership':{
        if(await tx.workspace.count({where:{id:wid,organisationScope:{not:'LEGACY'}}}))invalid('Manage customers in Products & Services');
        const audience=await tx.organizationPortal.findFirst({where:{portalId:pid,id:text(v.audienceId,'organisation')}});
        const grant=await tx.portalGrant.findFirst({where:{portalId:pid,kind:'CUSTOMER',revokedAt:null,contact:{email:text(v.email,'email').toLowerCase()}}});
        if(!audience || !grant)invalid('Choose an organisation and an invited customer');
        const data={organizationId:audience.organizationId,contactId:grant.contactId};
        await tx.organizationMember.upsert({where:{organizationId_contactId:data},create:{...data,revokedAt:v.revoke===true?new Date():null},update:{revokedAt:v.revoke===true?new Date():null}});break;
      }
      case 'binding':{
        const form=await tx.activityForm.findUnique({where:{id:text(v.formId,'form')},include:formDetails});
        if(!form || !validForm(form,wid) || form.configVersion!==v.version)invalid('Select a current published internal Request or Incident form with Summary, supported fields and a default creator');
        try{await checkForm(tx,form);}catch{invalid('The form actor, fields or activity scheme require review');}
        const map=v.statusMap??defaults;
        if(typeof map!=='object' || !map || Array.isArray(map) || Object.values(map).some(x=>!publicStatuses.includes(x)))invalid('Invalid public status map');
        const displayOrder=v.displayOrder??0;
        if(typeof displayOrder!=='number'||!Number.isInteger(displayOrder)||displayOrder<0||displayOrder>9999)invalid('Choose a display order between 0 and 9999');
        const key=slug(v.slug),data={displayOrder,formId:form.id,approvedConfigVersion:form.configVersion,displayName:text(v.name,'name'),category:text(v.category || 'Support','category'),statusMap:map as Prisma.InputJsonObject,enabled:v.enabled!==false};
        await tx.portalRequestType.upsert({where:{portalId_slug:{portalId:pid,slug:key}},create:{portalId:pid,slug:key,...data},update:{...data,...(await tx.portalRequestType.count({where:{portalId:pid,slug:key,formId:{not:form.id}}}) ? {customerTransitionIds:[]}:{}),revision:{increment:1}}});break;
      }
      case 'customerTransition': {
        const binding = await tx.portalRequestType.findFirst({where:{portalId:pid,id:text(v.bindingId,'request type')},include:{form:true}});
        if (!binding || binding.form.workspaceId!==wid || typeof v.enabled!=='boolean') invalid('Choose a request type and permission');
        const edges = await workflow.list(tx,wid,binding.form.activityTypeId);
        const edge = edges.find(e=>e.id===v.edgeId);
        if (!edge) invalid('The published workflow changed. Reload its transitions.');
        const selected = new Set(binding.customerTransitionIds.filter(id=>edges.some(e=>e.id===id)));
        if (v.enabled) selected.add(edge.id); else selected.delete(edge.id);
        await tx.portalRequestType.update({where:{id:binding.id},data:{customerTransitionIds:[...selected]}});
        break;
      }
      case 'offering':await saveOffering(tx,wid,pid,v);break;
      default:invalid('Unknown service desk command');
    }
    return {};
  });
}

async function validSession(tx:Tx,p:HostPortal,c:Customer) {
  const now=new Date();
  if(p.type!=='SERVICE_DESK' || !await tx.portalSession.count({where:{hash:c.hash,grantId:c.grantId,host:p.primaryHost,revokedAt:null,idleUntil:{gt:now},expiresAt:{gt:now},grant:{
    portalId:p.id,kind:'CUSTOMER',revokedAt:null,contactId:c.contactId,contact:{disabledAt:null,verifiedAt:{not:null}}}}}))throw new RegistryError(401,'Sign in to continue');
}
const orgFilter=(p:HostPortal,c:Customer)=>({portalId:p.id,enabled:true,organization:{...selectedOrganisation(p.workspaceId),members:{some:{contactId:c.contactId,revokedAt:null}}}});
async function audience(tx:Tx,p:HostPortal,c:Customer,oid:string) {
  await validSession(tx,p,c);
  if(oid==='me')return {id:oid,organizationId:null,brandName:'Personal requests',sharingDefault:'OWN'};
  const org=await tx.organizationPortal.findFirst({where:{...orgFilter(p,c),id:oid}});
  if(!org)throw miss();
  return org;
}
export async function organizationLogo(p:HostPortal,c:Customer,oid:string){
  const a=await audience(prisma,p,c,oid);
  if(!a.organizationId)throw miss();
  const org=await prisma.customerOrganization.findUnique({where:{id:a.organizationId},select:{logoPng:true}});
  if(!org?.logoPng)throw miss();return org.logoPng;
}
export async function organizations(p: HostPortal, c: Customer, query: Input) {
  const term = typeof query.q === 'string' ? query.q.trim().slice(0, 160) : '';
  return prisma.$transaction(async tx => {
    await validSession(tx, p, c);
    const where = {
      ...orgFilter(p, c),
      brandName: { contains: term, mode: 'insensitive' as const },
    };
    let after: Prisma.OrganizationPortalWhereInput | undefined;
    if (query.cursor) {
      if (typeof query.cursor !== 'string' || query.cursor.length > 100) throw miss();
      const cursor = await tx.organizationPortal.findFirst({
        where: { ...where, id: query.cursor }, select: { brandName: true, id: true },
      });
      if (!cursor) throw miss();
      after = { OR: [
        { brandName: { gt: cursor.brandName } },
        { brandName: cursor.brandName, id: { gt: cursor.id } },
      ] };
    }
    const rows = await tx.organizationPortal.findMany({
      where: { ...where, AND: after }, orderBy: [{ brandName: 'asc' }, { id: 'asc' }],
      select: { id: true, brandName: true, sharingDefault: true }, take: 21,
    });
    return { organizations: rows.slice(0, 20), next: rows.length > 20 ? rows[19].id : null };
  }, { isolationLevel: 'RepeatableRead' });
}
const requestInclude={requestType:{select:{statusMap:true}},activity:{select:{currentStatus:{select:{key:true}}}}};
type Row=Prisma.ServiceRequestGetPayload<{include:typeof requestInclude}>;
export function customerStatus(map:unknown,status:string){
  const label=(map as Record<string,unknown> | null)?.[status];
  return typeof label==='string' && publicStatuses.includes(label)?label:'In review';
}
const summary=(r:Row)=>({ref:r.publicRef,title:r.publicSummary,status:customerStatus(r.requestType.statusMap,r.activity.currentStatus.key),updatedAt:r.updatedAt,createdAt:r.createdAt,visibility:r.visibility,offering:r.offeringName});
const visible=(p:HostPortal,c:Customer,oid:string) :Prisma.ServiceRequestWhereInput=>({
  requestType:{portalId:p.id},
  ...(oid==='me'?{organizationPortalId:null,requesterContactId:c.contactId,visibility:'OWN'}:
    {organizationPortalId:oid,audience:orgFilter(p,c)}),activity:{workspaceId:p.workspaceId,workspace:{visibility:'PRIVATE' as const},archivedAt:null,deletedAt:null},
  OR:[{requesterContactId:c.contactId},{visibility:'ORGANIZATION'}]});
async function approvedTypes(tx:Tx,p:HostPortal,oid:string){
  const bindings=await tx.portalRequestType.findMany({where:{portalId:p.id,enabled:true,form:activeForm},orderBy:[{displayOrder:'asc'},{displayName:'asc'}],include:{form:{include:formDetails}}});
  const offerings=await customerOfferings(tx,p.workspaceId,p.id,oid);
  return bindings.filter(b=>b.form.configVersion===b.approvedConfigVersion && validForm(b.form,p.workspaceId)).map(b=>({...b,offerings:offerings.filter(o=>o.typeId===b.id)}));
}
export async function customerDesk(p:HostPortal,c:Customer,oid:string,q:Input) {
  return prisma.$transaction(async tx=>{
    const org=await audience(tx,p,c,oid);
    const hasLogo=org.organizationId && await tx.customerOrganization.count({where:{id:org.organizationId,logoPng:{not:null}}});
    const rows=await tx.serviceRequest.findMany({where:{...visible(p,c,oid),...(q.scope==='mine'?{requesterContactId:c.contactId}:q.scope==='shared'&&oid!=='me'?{visibility:'ORGANIZATION'}:{})},include:requestInclude,orderBy:[q.sort==='created'?{createdAt:'desc'}:{updatedAt:'desc'},{publicRef:'asc'}]});
    const needle=typeof q.q==='string'?q.q.trim().toLowerCase().slice(0,160):'';
    const matching=rows.map(summary).filter(r=>!needle || r.title.toLowerCase().includes(needle) || r.ref.toLowerCase().includes(needle));
    const filtered=matching.filter(r=>!q.status || r.status===q.status);
    const start=q.cursor?filtered.findIndex(r=>r.ref===q.cursor)+1:0;if(q.cursor && !start)throw miss();
    const page=filtered.slice(start,start+20);
    const types=await approvedTypes(tx,p,oid);
    const articles=await liveArticles(tx,p.workspaceId,p.id);
    return {organization:{id:org.id,name:org.brandName,sharingDefault:org.sharingDefault,hasLogo:!!hasLogo},requests:page,next:start+20<filtered.length?page[page.length-1].ref:null,
      counts:matching.reduce<Record<string,number>>((acc,r)=>{acc[r.status]=(acc[r.status]||0)+1;return acc;},{}),
      types:types.map(b=>({slug:b.slug,name:b.displayName,category:b.category,offerings:b.offerings.map(({id,name,description,choices,help})=>({id,name,description,choices,help})),fields:formView(b.form),version:b.approvedConfigVersion,revision:b.revision})),
      articles:articles.filter(a=>!needle || (a.title+' '+a.safeText).toLowerCase().includes(needle)).map(a=>({slug:a.slug,title:a.title}))};
  },{isolationLevel:'RepeatableRead'});
}
export async function helpArticle(p:HostPortal,c:Customer,oid:string,slug:string) {
  await audience(prisma,p,c,oid);
  const doc=(await liveArticles(prisma,p.workspaceId,p.id)).find(a=>a.slug===slug);
  if(!doc)throw miss();return {title:doc.title,body:doc.safeText};
}
const transitionInclude={
  activity:{select:{activityTypeId:true,currentStatusId:true,currentStatus:{select:{key:true}}}},
  requestType:{select:{
    enabled:true,portalId:true,approvedConfigVersion:true,customerTransitionIds:true,statusMap:true,
    form:{select:{workspaceId:true,activityTypeId:true,status:true,access:true,configVersion:true}}
  }}
} satisfies Prisma.ServiceRequestInclude;
type TransitionRow=Prisma.ServiceRequestGetPayload<{include:typeof transitionInclude}>;

async function requestEdges(tx:Tx,p:HostPortal,c:Customer,oid:string,ref:string) {
  const row=await tx.serviceRequest.findFirst({where:{...visible(p,c,oid),requesterContactId:c.contactId,publicRef:ref},
    include:transitionInclude});
  return allowedEdges(tx,p,c,row);
}

async function allowedEdges(tx:Tx,p:HostPortal,c:Customer,row:TransitionRow|null){
  if(!row || row.requesterContactId!==c.contactId)return [];
  const binding=row.requestType;
  if (!binding.enabled || binding.portalId!==p.id || binding.form.workspaceId!==p.workspaceId ||
      binding.form.activityTypeId!==row.activity.activityTypeId || binding.form.status!=='PUBLISHED' || binding.form.access!=='INTERNAL' ||
      binding.approvedConfigVersion!==binding.form.configVersion || !binding.customerTransitionIds.length) return [];
  return (await workflow.list(tx,p.workspaceId,row.activity.activityTypeId))
    .filter(e=>e.from.id===row.activity.currentStatusId && binding.customerTransitionIds.includes(e.id))
    .map(edge=>({edge,activityId:row.activityId,label:customerStatus(binding.statusMap,edge.to.key)}));
}
export async function customerTransition(p:HostPortal,c:Customer,oid:string,ref:string,id:unknown) {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id='INSTANCE' FOR UPDATE`;
    await audience(tx,p,c,oid);
    const choice=(await requestEdges(tx,p,c,oid,ref)).find(item=>item.edge.id===id);
    if (!choice || !await workflow.apply(tx,choice.activityId,c.contactId,choice.edge))
      throw new RegistryError(409,'This action is no longer available. Refresh the request.');
    await tx.serviceRequest.update({where:{publicRef:ref},data:{updatedAt:new Date()}});
  },{isolationLevel:'Serializable'});
}
export async function detail(p:HostPortal,c:Customer,oid:string,ref:string) {
  return prisma.$transaction(async tx=>{
    // The scoped request lookup checks membership, catalogue selection and portal
    // ownership in this snapshot. Do not repeat it to derive the displayed actions.
    await validSession(tx,p,c);
    const row=await tx.serviceRequest.findFirst({where:{...visible(p,c,oid),publicRef:ref},include:{...transitionInclude,messages:{where:{audience:'PUBLIC'},select:{id:true,body:true,authorKind:true,createdAt:true},orderBy:[{createdAt:'asc'},{id:'asc'}]}}});
    if(!row)throw miss();return {...summary(row),answers:row.publicAnswers,messages:row.messages,transitions:(await allowedEdges(tx,p,c,row)).map(r=>({id:r.edge.id,label:r.label}))};
  },{isolationLevel:'RepeatableRead'});
}
function clientKey(key:unknown){if(typeof key!=='string'||!/^[A-Za-z0-9-]{16,100}$/.test(key))invalid('A valid submission key is required');return key;}
export type FormWriter=(tx:Tx,input:{code:string;configVersion:number;idempotencyKey:string;summary:string;externalEmail:string;values:Record<string,unknown>;submitter:null},portal:{workspaceId:string;bind:(id:string)=>Promise<void>})=>Promise<void>;
let formWriter:FormWriter;
type FormCheck=(tx:Tx,form:Form)=>Promise<void>;
let checkForm:FormCheck;
export function bindFormWriter(writer:FormWriter,check:FormCheck){formWriter=writer;checkForm=check;}
const digest=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export async function createRequest(p:HostPortal,c:Customer,oid:string,key:unknown,v:Input) {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id='INSTANCE' FOR UPDATE`;
    const org=await audience(tx,p,c,oid);
    const review=await tx.portalStaffReview.findUnique({where:{workspaceId:p.workspaceId}});
    if(!review)throw new RegistryError(409,'Staff access review is required');
    const b=(await approvedTypes(tx,p,oid)).find(t=>t.slug===v.typeSlug);
    if(!b || b.approvedConfigVersion!==v.configVersion || b.revision!==v.bindingRevision)throw new RegistryError(409,'Request type changed. Refresh before submitting.');
    const vis=sharing(v.visibility || org.sharingDefault),values=v.values;
    if(oid==='me' && vis!=='OWN')invalid('Personal requests are private');
    if(typeof values!=='object' || !values || Array.isArray(values))invalid('Invalid request answers');
    const entries=Object.entries(values).sort(([a],[b])=>a.localeCompare(b));
    const answers:{label:string;value:string}[]=[],mapped:Record<string,unknown>={};
    let title='';
    for(const [id,raw] of entries){
      const field=b.form.fields.find(f=>f.id===id);if(!field)invalid('Unapproved field');
      let value:unknown=raw,display:string;
      if(field.field.type==='SINGLE_SELECT' || field.field.type==='MULTI_SELECT'){
        if(field.field.type==='MULTI_SELECT' && !Array.isArray(raw))invalid('Invalid selection');
        const selected=(Array.isArray(raw)?raw:[raw]).map(k=>{const o=field.options.find(o=>o.id===k);if(!o)invalid('Invalid choice');return o;});
        value=field.field.type==='SINGLE_SELECT'?selected[0]?.optionId:selected.map(o=>o.optionId);
        display=selected.map(o=>o.option.label).join(', ');
      }else{
        if(!['string','number','boolean'].includes(typeof raw) || String(raw).length>12000)invalid('Invalid answer');
        if(field.field.type==='TOGGLE' && typeof raw!=='boolean')invalid('Choose yes or no');
        display=String(raw);if(field.field.key==='SUMMARY')title=text(display,'summary',250);
      }
      mapped[field.fieldId]=value;answers.push({label:field.label || field.field.name,value:display});
    }
    if(!title)invalid('Summary is required');
    const offering=v.offeringId?b.offerings.find(o=>o.id===v.offeringId):null;if(v.offeringId && !offering)invalid('Offering unavailable');
    const choiceKeys=Array.isArray(v.choices)?v.choices:[];
    const choices=choiceKeys.map(k=>{const choice=offering?.choices.find(c=>c.key===k);if(!choice)invalid('Offering choice is unavailable');return choice;});
    if(new Set(choices.map(c=>c.kind)).size!==choices.length)invalid('Choose at most one component and version');
    const idempotencyKey=digest([p.id,oid,c.contactId,b.formId,clientKey(key)]),requestHash=digest([b.revision,entries,vis,offering?.id,choiceKeys]);
    const existing=await tx.activityFormSubmission.findUnique({where:{formId_idempotencyKey:{formId:b.formId,idempotencyKey}},include:{activity:{select:{serviceRequest:true}}}});
    if(existing){const row=existing.activity.serviceRequest;if(!row || row.requestHash!==requestHash)throw new RegistryError(409,'Submission key used for different answers');return {ref:row.publicRef,replay:true};}
    let ref='';
    await formWriter(tx,{code:b.form.code,configVersion:b.approvedConfigVersion,idempotencyKey,summary:title,externalEmail:c.email,values:mapped,submitter:null},{workspaceId:p.workspaceId,bind:async activityId=>{
      const row=await tx.serviceRequest.create({data:{activityId,organizationPortalId:oid==='me'?null:oid,requesterContactId:c.contactId,requestTypeId:b.id,sourceConfigVersion:b.approvedConfigVersion,requestHash,visibility:vis,publicSummary:title,offeringName:offering?.name,offeringId:offering?.id,offeringSelection:offering?{entity:offering.entityName,service:offering.serviceName,choices}:undefined,publicAnswers:answers}});
      if(offering?.defaultAgentId && review.agentIds.includes(offering.defaultAgentId)){
        const agent=await tx.user.findFirst({where:{id:offering.defaultAgentId,isAccountEnabled:true,lifecycleStatus:'ACTIVE'}});
        if(agent && await can(agent.id,agent.globalRole,p.workspaceId,'ASSIGNABLE_USER'))await tx.activity.update({where:{id:activityId},data:{assigneeId:agent.id}});
      }
      const native=await tx.activity.findUniqueOrThrow({where:{id:activityId},select:{priorityOption:{select:{key:true}}}});
      await beginClocks(tx,p.id,row.publicRef,native.priorityOption?.key || null,row.createdAt);
      await enqueue(tx,row.publicRef,'RECEIPT','CUSTOMER',c.contactId);
      ref=row.publicRef;
    }});
    if(!ref)throw new RegistryError(409,'Request was not created');
    return {ref,replay:false};
  });
}
export async function appendMessage(tx:Tx,ref:string,authorKind:string,authorId:string,mode:string,key:unknown,raw:unknown){
  const body=text(raw,'message',10000),client=clientKey(key);
  if(/\{\{|!\[|<\/?[a-z]/i.test(body))invalid('Enter a plain-text message');
  const unique={requestRef:ref,authorKind,authorId,clientKey:client};
  const storedBody=mode==='INTERNAL'?digest(body):body;
  const old=await tx.portalMessage.findUnique({where:{requestRef_authorKind_authorId_clientKey:unique}});
  if(old){if(old.body!==storedBody||old.audience!==mode)throw new RegistryError(409,'Reply key used for different content');return;}
  const message=await tx.portalMessage.create({data:{...unique,audience:mode,body:storedBody}});
  if(mode==='INTERNAL'){const r=await tx.serviceRequest.findUniqueOrThrow({where:{publicRef:ref}});await tx.activityComment.create({data:{activityId:r.activityId,authorId,body,createdAt:message.createdAt}});}
  if(mode==='PUBLIC')await clockEvent(tx,ref,authorKind==='AGENT'?'AGENT_REPLY':'CUSTOMER_REPLY',message.createdAt);
  if(mode==='PUBLIC'){
    const request=await tx.serviceRequest.update({where:{publicRef:ref},data:{updatedAt:message.createdAt},include:{activity:{select:{workspaceId:true,assigneeId:true}}}});
    if(authorKind==='AGENT')await enqueue(tx,ref,'REPLY:'+message.id,'CUSTOMER',request.requesterContactId);
    else {
      const review=await tx.portalStaffReview.findUnique({where:{workspaceId:request.activity.workspaceId}});
      const assigned=request.activity.assigneeId;
      const agent=assigned && review?.agentIds.includes(assigned)?assigned:review?.agentIds[0];
      if(agent)await enqueue(tx,ref,'REPLY:'+message.id,'AGENT',agent);
    }
  }
}
export function reply(p:HostPortal,c:Customer,oid:string,ref:string,key:unknown,message:unknown){
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id='INSTANCE' FOR UPDATE`;
    await audience(tx,p,c,oid);
    if(!await tx.serviceRequest.count({where:{...visible(p,c,oid),publicRef:ref}}))throw miss();
    await appendMessage(tx,ref,'CUSTOMER',c.contactId,'PUBLIC',key,message);
  });
}
export async function requireAgent(wid:string,pid:string,actor:Actor){
  const [portal,review,user]=await Promise.all([prisma.workspacePortal.findFirst({where:{id:pid,workspaceId:wid,type:'SERVICE_DESK',archivedAt:null},select:{id:true}}),
    prisma.portalStaffReview.findUnique({where:{workspaceId:wid},select:{agentIds:true}}),prisma.user.findUnique({where:{id:actor.userId},select:{globalRole:true,isAccountEnabled:true,lifecycleStatus:true}})]);
  if(!portal || !review?.agentIds.includes(actor.userId) || !user?.isAccountEnabled || user.lifecycleStatus!=='ACTIVE' || !await can(actor.userId,user.globalRole,wid,'VIEW_ACTIVITIES'))throw new RegistryError(403,'Service agent access required');
}

const queueScope=(wid:string,pid:string)=>({activity:{workspaceId:wid,archivedAt:null,deletedAt:null},requestType:{portalId:pid}});
export async function agentQueue(wid:string,pid:string,actor:Actor,q:Input={}){
  await requireAgent(wid,pid,actor);
  return queueRows(queueScope(wid,pid),actor,q,typeof q.filter==='string'?q.filter:'All',{});
}
async function queueRows(scope:Prisma.ServiceRequestWhereInput,actor:Actor,q:Input,filter:string,extra:Record<string,Prisma.ServiceRequestWhereInput>){
  const filters:Record<string,Prisma.ServiceRequestWhereInput>={All:{},...extra,Mine:{activity:{assigneeId:actor.userId}},Unassigned:{activity:{assigneeId:null}},
    'At risk':{clocks:{some:{endedAt:null,state:'RUNNING',breachedAt:null,notices:{some:{kind:'WARNING'}}}}},Breached:{clocks:{some:{breachedAt:{not:null}}}}};
  if(!Object.hasOwnProperty.call(filters,filter))invalid('Unknown queue');
  const term=typeof q.search==='string'?q.search.trim().slice(0,120):'';
  if(term){
    const match={contains:term,mode:'insensitive' as const};
    scope={AND:[scope,{OR:[{publicSummary:match},{activity:{key:match}},{audience:{brandName:match}},{requestType:{displayName:match}},{requester:{email:match}}]}]};
  }
  const where={AND:[scope,filters[filter]]};
  const cursor=typeof q.cursor==='string'?q.cursor:undefined;
  if(cursor && !await prisma.serviceRequest.count({where:{...where,publicRef:cursor}}))throw miss();
  const rows=await prisma.serviceRequest.findMany({where,...(cursor?{cursor:{publicRef:cursor},skip:1}:{}),include:{...requestInclude,requestType:{select:{statusMap:true,displayName:true,portalId:true}},requester:{select:{email:true}},audience:{select:{brandName:true,portalId:true}},activity:{select:{key:true,assigneeId:true,assignee:{select:{fullName:true,email:true}},currentStatus:{select:{key:true}}}},
    clocks:{orderBy:{startedAt:'desc'},include:{
      _count:{select:{notices:{where:{kind:'WARNING'}}}},
      policy:{include:{field:{select:{name:true}}}},notices:{where:{recipientId:actor.userId},select:{kind:true,createdAt:true}}}}},orderBy:[{updatedAt:q.sort==='Oldest'?'asc':'desc'},{publicRef:'asc'}],take:51});
  // Derive counts from the authorised result only when it is the entire queue.
  // Filtered and paged results still need counts over the full authorised scope.
  let counts: Record<string,number>;
  if(filter==='All' && !cursor && rows.length<=50){
    counts={
      All:rows.length,
      Mine:rows.filter(r=>r.activity.assigneeId===actor.userId).length,
      Unassigned:rows.filter(r=>r.activity.assigneeId===null).length,
      'At risk':rows.filter(r=>r.clocks.some(c=>!c.endedAt && c.state==='RUNNING' && !c.breachedAt && c._count.notices>0)).length,
      Breached:rows.filter(r=>r.clocks.some(c=>!!c.breachedAt)).length
    };
    if(Object.hasOwnProperty.call(extra,'Open')){
      const waiting=rows.filter(r=>summary(r).status==='Waiting for you').length;
      counts['Waiting for customer']=waiting;
      counts.Open=rows.filter(r=>['Open','In progress','In review','Waiting for you'].includes(summary(r).status)).length;
    }
  }else{
    counts=Object.fromEntries(await Promise.all(Object.entries(filters).map(async([name,predicate])=>[name,await prisma.serviceRequest.count({where:{AND:[scope,predicate]}})])));
  }
  const page=rows.slice(0,50);
  return {counts,next:rows.length>50?page[49].publicRef:null,requests:page.map(r=>({...summary(r),activityId:r.activityId,requestType:r.requestType.displayName,requester:r.requester.email,assignee:r.activity.assignee?.fullName||r.activity.assignee?.email||'Unassigned',portalId:r.requestType.portalId,activityKey:r.activity.key,organization:r.audience?.brandName||'Personal',mine:r.activity.assigneeId===actor.userId,unassigned:!r.activity.assigneeId,
    clocks:r.clocks.map(c=>({id:c.id,field:c.policy.field.name,state:c.state,goal:c.goal,dueAt:c.dueAt,breachedAt:c.breachedAt,endedAt:c.endedAt,startedAt:c.startedAt,number:c.number,remaining:c.remainingSeconds,calendar:(c.snapshot as {calendar?:{zone:string}}).calendar?.zone || 'Continuous',notices:c.notices}))}))};
}
export async function agentThread(wid:string,pid:string,actor:Actor,ref:string){
  await requireAgent(wid,pid,actor);
  const r=await prisma.serviceRequest.findFirst({where:{...queueScope(wid,pid),publicRef:ref},include:{activity:{select:{comments:{where:{deletedAt:null},select:{body:true,createdAt:true}}}},messages:{where:{audience:'PUBLIC'},orderBy:{createdAt:'asc'},select:{audience:true,body:true,authorKind:true,createdAt:true}}}});
  if(!r)throw miss();return {messages:[...r.messages,...r.activity.comments.map(note=>({...note,authorKind:'AGENT',audience:'INTERNAL'}))].sort((a,b)=>+a.createdAt-+b.createdAt),answers:r.publicAnswers};
}
export async function agentReply(wid:string,pid:string,actor:Actor,ref:string,v:Input,key:unknown){
  await requireAgent(wid,pid,actor);
  const staff=await prisma.user.findUniqueOrThrow({where:{id:actor.userId},select:{globalRole:true}});
  if(!await can(actor.userId,staff.globalRole,wid,'EDIT_ACTIVITIES'))throw new RegistryError(403,'Edit activities permission required');
  if(v.audience!=='PUBLIC'&&v.audience!=='INTERNAL')invalid('Select public reply or internal note');
  const mode=v.audience;
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id='INSTANCE' FOR UPDATE`;
    const r=await tx.serviceRequest.findFirst({where:{...queueScope(wid,pid),publicRef:ref}});
    const review=await tx.portalStaffReview.findUnique({where:{workspaceId:wid}});
    if(!r || !review?.agentIds.includes(actor.userId))throw miss();
    await appendMessage(tx,ref,'AGENT',actor.userId,mode,key,v.body);
  });
}

type WorkspaceQueueScope=(workspaceId:string,boardId:string,viewerUserId:string)=>Promise<{activity:Prisma.ActivityWhereInput;typeIds:string[]}>;
let resolveQueue:WorkspaceQueueScope;
export function bindWorkspaceQueue(resolve:WorkspaceQueueScope){resolveQueue=resolve}
export async function workspaceQueue(wid:string,actor:Actor,q:Input){
  const filter=typeof q.filter==='string'?q.filter:'All';
  const boardId=text(q.board,'queue');
  const config=await resolveQueue(wid,boardId,actor.userId);
  const portals=await prisma.workspacePortal.findMany({where:{workspaceId:wid,type:'SERVICE_DESK',archivedAt:null},select:{id:true}});
  if(!portals.length)return {requests:[],counts:{},next:null,setup:'Create a service portal in workspace settings, then approve its staff.'};
  await requireAgent(wid,portals[0].id,actor);
  const ids=portals.map(p=>p.id);
  const scope:Prisma.ServiceRequestWhereInput={activity:{AND:[{workspaceId:wid,archivedAt:null,deletedAt:null},config.activity]},
    requestType:{portalId:{in:ids}},...(config.typeIds.length?{requestTypeId:{in:config.typeIds}}:{})};
  const bindings=await prisma.portalRequestType.findMany({where:{portalId:{in:ids}},select:{id:true,statusMap:true}});
  function withStatus(labels:string[]):Prisma.ServiceRequestWhereInput {
    return {OR:bindings.map(binding=>{
      const fallback=labels.includes('In review');
      const keys=Object.entries((binding.statusMap||{}) as Record<string,string>)
        .filter(([,label])=>labels.includes(label)!==fallback).map(([key])=>key);
      return {requestTypeId:binding.id,activity:{currentStatus:{key:fallback?{notIn:keys}:{in:keys}}}};
    })};
  }
  return queueRows(scope,actor,q,filter,{Open:withStatus(['Open','In progress','Waiting for you','In review']),'Waiting for customer':withStatus(['Waiting for you'])});
}
export async function workspaceTypes(wid:string,actor:Actor){
  
  const portals=await prisma.workspacePortal.findMany({where:{workspaceId:wid,type:'SERVICE_DESK',archivedAt:null},select:{id:true}});
  if(!portals.length)return [];
  await requireAgent(wid,portals[0].id,actor);
  return prisma.portalRequestType.findMany({where:{portalId:{in:portals.map(p=>p.id)},enabled:true},select:{id:true,displayName:true,portal:{select:{name:true}}}});
}
