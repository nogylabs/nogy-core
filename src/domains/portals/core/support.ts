import { clockProjection } from '../../../shared/utils/service-time.js';
import { configuredFields, definitions, deskDefinitions, saveConfiguration } from './request-types.js';
import { intake } from './request-intake.js';
import {selectedOrganisation} from './organisation-scope.js';
import { deskNotificationRecipient, isEligibleDeskUser } from './desk-staff.js';
import { provisionServiceGoals } from '../../../platform/config/service-desk-sla-defaults.js';
import sharp from 'sharp';
import { enqueue } from './delivery.js';
import { createHash } from 'node:crypto';
import { Prisma, type ActivityStatus } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { change, read, type Actor } from './registry.js';
import { invalid, RegistryError, text } from './validation.js';
import type { HostPortal } from './identity.js';
import { beginClocks, clockEvent } from './service-clock.js';
import { liveArticles } from './documentation-reader.js';

type Tx=Prisma.TransactionClient;
type Input=Record<string,unknown>;
type Customer={contactId:string;grantId:string;email:string;hash:string};
const miss=()=>new RegistryError(404,'Service desk item unavailable');
const publicStatuses=['Open','In progress','Waiting for you','Resolved','Cancelled','In review'];
const defaults:Record<string,string>={TODO:'Open',OPEN:'Open',IN_PROGRESS:'In progress',WAITING_FOR_CUSTOMER:'Waiting for you',RESOLVED:'Resolved',DONE:'Resolved',CLOSED:'Resolved',CANCELLED:'Cancelled'};

function sharing(value:unknown) {if(value!=='OWN'&&value!=='ORGANIZATION')invalid('Choose a request audience');return value;}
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
  const assignable=[];
  for (const person of people) {
    if (await isEligibleDeskUser(person.id, wid, 'ASSIGNABLE_USER')) assignable.push(person);
  }
  return {visibility:workspace.visibility,people,assignable};
}
export async function requestSettings(wid:string,pid:string,actor:Actor){
  const portal=await read(wid,pid,actor);
  if(portal.type!=='SERVICE_DESK')throw miss();
  return deskDefinitions(prisma,wid,pid,workflow.list);
}
export async function staffSettings(wid:string,pid:string,actor:Actor){
  const portal=await read(wid,pid,actor);
  if(portal.type!=='SERVICE_DESK')throw miss();
  const [roster,organizations,configuration,policies,statuses]=await Promise.all([
    staffRoster(prisma,wid),
    prisma.organizationPortal.findMany({where:{portalId:pid,organization:selectedOrganisation(wid)},include:{organization:{select:{id:true,name:true,members:{include:{contact:{select:{email:true}}}}}}},orderBy:{brandName:'asc'}}),
    prisma.portalRequestType.findMany({where:{portalId:pid},select:{id:true,displayName:true,enabled:true}}),
    prisma.portalSlaPolicy.findMany({where:{portalId:pid},include:{field:{select:{name:true}}}}),
    prisma.activityStatus.findMany({select:{key:true,name:true}})]);
  const slaFields=await prisma.fieldDefinition.findMany({where:{type:'SLA'},select:{id:true,name:true}});
  return {pending:[],requireCustomerApproval:false,transitionGroups:[],roster,review:null,organizations,slaFields,
    bindings:configuration,policies,statuses,defaults};
}
export function deskCommand(wid:string,pid:string,actor:Actor,match:string|undefined,v:Input) {
  return change(wid,pid,actor,match,'PORTAL_SERVICE_SETTINGS',async(tx,p)=>{
    if(p.type!=='SERVICE_DESK')throw miss();
    switch(v.action){
      case 'approvalMode':
      case 'reviewCustomer':
        invalid('Desk access is managed in Portal settings');
        break;
      case 'suggestSlas': await provisionServiceGoals(tx,wid,{id:pid,actorId:actor.userId});break;
      case 'review':{
        invalid('Staff access follows workspace membership');
      }
      case 'organization':{
        invalid('Manage organisations in Products & Services');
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
        invalid('Manage customers in Customers and access');
      }
      case 'requestGroup':
      case 'requestType':
      case 'requestGroups':
      case 'requestEnabled':
        await saveConfiguration(tx,wid,pid,v,workflow.list,defaults);
        break;
      case 'offering':invalid('Offerings are no longer configured on the service desk');break;
      default:invalid('Unknown service desk command');
    }
    return {};
  });
}

async function validSession(tx:Tx,p:HostPortal,c:Customer) {
  const now=new Date();
  if(p.type!=='SERVICE_DESK')throw new RegistryError(401,'Sign in to continue');
  if (p.helpPrefix !== undefined) {
    const host = new URL(p.primaryHost).origin;
    const sessionOk = await tx.helpCentreCustomerSession.count({where:{hash:c.hash,contactId:c.contactId,host,revokedAt:null,idleUntil:{gt:now},expiresAt:{gt:now}}});
    if (!sessionOk) throw new RegistryError(401,'Sign in to continue');
    const { entitledServiceDesk } = await import('./customer-entitlements.js');
    if (!(await entitledServiceDesk(c.contactId, p.id))) throw new RegistryError(404,'This page is unavailable.');
    return;
  }
  if(!await tx.portalSession.count({where:{hash:c.hash,grantId:c.grantId,host:p.primaryHost,revokedAt:null,idleUntil:{gt:now},expiresAt:{gt:now},grant:{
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
const requestInclude={
  requestType:{select:{statusMap:true,displayName:true,icon:true,slug:true}},
  activity:{select:{key:true,currentStatus:{select:{key:true,category:true,color:true}},reporter:{select:{fullName:true,email:true}}}},
  requester:{select:{email:true,linkedUser:{select:{fullName:true,email:true}}}},
};
type Row=Prisma.ServiceRequestGetPayload<{include:typeof requestInclude}>;
export function customerStatus(map:unknown,status:string){
  const label=(map as Record<string,unknown> | null)?.[status];
  return typeof label==='string' && publicStatuses.includes(label)?label:'In review';
}
type SummaryRow={
  publicRef:string;publicSummary:string;updatedAt:Date;createdAt:Date;visibility:string;
  requestType:{statusMap:unknown};
  activity:{key?:string;currentStatus:{key:string;category?:string;color?:string|null};reporter?:{fullName:string|null;email:string|null}|null};
  requester?:{email:string;linkedUser?:{fullName:string|null;email:string|null}|null};
};
const reporterOf=(r:SummaryRow)=>({
  name:(r.requester?.linkedUser?.fullName||r.activity.reporter?.fullName||'').trim() || r.requester?.email || '',
  email:r.requester?.email || r.requester?.linkedUser?.email || r.activity.reporter?.email || '',
});
const summary=(r:SummaryRow)=>({
  ref:r.publicRef,key:r.activity.key||r.publicRef,title:r.publicSummary,status:customerStatus(r.requestType.statusMap,r.activity.currentStatus.key),
  statusCategory:r.activity.currentStatus.category,statusColor:r.activity.currentStatus.color,
  updatedAt:r.updatedAt,createdAt:r.createdAt,visibility:r.visibility,reporter:reporterOf(r),
});
function parseStatuses(value:unknown){
  const raw=Array.isArray(value)?value:typeof value==='string'?value.split(','):[];
  return [...new Set(raw.map(item=>typeof item==='string'?item.trim():'').filter(item=>publicStatuses.includes(item)))];
}
function listOrder(q:Input):Prisma.ServiceRequestOrderByWithRelationInput[]{
  const dir=q.dir==='asc'?'asc':'desc';
  const sort=typeof q.sort==='string'?q.sort:'updated';
  if(sort==='request')return [{publicSummary:dir},{publicRef:'asc'}];
  if(sort==='type')return [{requestType:{displayName:dir}},{publicRef:'asc'}];
  if(sort==='status')return [{activity:{currentStatus:{key:dir}}},{publicRef:'asc'}];
  if(sort==='reporter')return [{requester:{email:dir}},{publicRef:'asc'}];
  if(sort==='created')return [{createdAt:dir},{publicRef:'asc'}];
  return [{updatedAt:dir},{publicRef:'asc'}];
}
const visible=(p:HostPortal,c:Customer,oid:string | null) :Prisma.ServiceRequestWhereInput=>({
  requestType:{portalId:p.id},
  ...(oid==='me'?{organizationPortalId:null,requesterContactId:c.contactId,visibility:'OWN'}:
    {organizationPortalId:oid??{not:null},audience:orgFilter(p,c)}),activity:{workspaceId:p.workspaceId,workspace:{visibility:'PRIVATE' as const},archivedAt:null,deletedAt:null},
  OR:[{requesterContactId:c.contactId},{visibility:'ORGANIZATION'}]});
// Match the same personal and organisation audiences as detail() before paging.
export async function customerRequests(p: HostPortal, c: Customer, q: Input) {
  return prisma.$transaction(async tx => {
    await validSession(tx,p,c);
    const accessible: Prisma.ServiceRequestWhereInput = {
      OR: [visible(p,c,'me'), visible(p,c,null)],
    };
    const types = await tx.portalRequestType.findMany({
      where:{portalId:p.id,requests:{some:accessible}},
      select:{id:true,slug:true,displayName:true,statusMap:true,icon:true,color:true}, orderBy:{displayName:'asc'},
    });
    // Customer status labels are mapped per type. Unmapped workflow states use In review.
    const byStatus = (status:string): Prisma.ServiceRequestWhereInput => ({
      OR:types.map(type=>{
        const keys=Object.keys((type.statusMap || {}) as object);
        const matching=keys.filter(key=>customerStatus(type.statusMap,key)===status);
        return {requestTypeId:type.id,activity:{currentStatus:{key:status==='In review'
          ? {notIn:keys.filter(key=>!matching.includes(key))} : {in:matching}}}};
      }),
    });
    const term=typeof q.q==='string'?q.q.trim().slice(0,160):'';
    const match={contains:term.replace(/[\\%_]/g,'\\$&'),mode:'insensitive' as const};
    const filter:Prisma.ServiceRequestWhereInput={
      AND:[accessible],
      ...(q.scope==='mine'?{requesterContactId:c.contactId}:q.scope==='shared'?{visibility:'ORGANIZATION'}:{}),
      ...(typeof q.type==='string' && q.type?{requestType:{slug:q.type}}:{}),
      ...(term?{OR:[{publicSummary:match},{publicRef:match},{activity:{key:match}}]}:{}),
    };
    const labels=parseStatuses(q.status);
    const where:Prisma.ServiceRequestWhereInput = labels.length
      ? {AND:[filter,{OR:labels.map(byStatus)}]} : filter;
    const cursor=typeof q.cursor==='string'?q.cursor:'';
    if(cursor && (cursor.length>100 || !await tx.serviceRequest.findFirst({where:{...where,publicRef:cursor},select:{publicRef:true}}))) throw miss();
    const rows=await tx.serviceRequest.findMany({
      where, take:21, ...(cursor?{cursor:{publicRef:cursor},skip:1}:{}),
      orderBy:listOrder(q),
      select:{publicRef:true, publicSummary:true,createdAt:true,updatedAt:true,visibility:true,
        activity:requestInclude.activity, requestType:{select:{displayName:true,statusMap:true,icon:true,slug:true}},
        requester:requestInclude.requester},
    });
    const counts:Record<string,number>={};
    if(q.report==='1' && types.length) for(const label of publicStatuses){
      const count=await tx.serviceRequest.count({where:{AND:[filter,byStatus(label)]}});
      if(count)counts[label]=count;
    }
    return {requests:rows.slice(0,20).map(r=>({...summary(r),type:r.requestType.displayName,typeIcon:r.requestType.icon,typeSlug:r.requestType.slug})),
      next:rows.length>20?rows[19].publicRef:null, statuses:publicStatuses, counts,
      types:types.map(t=>({slug:t.slug,name:t.displayName,icon:t.icon,color:t.color}))};
  },{isolationLevel:'RepeatableRead'});
}

async function approvedTypes(tx:Tx,p:{id:string;workspaceId:string},_oid:string){
  const [bindings,defs]=await Promise.all([
    tx.portalRequestType.findMany({where:{portalId:p.id,enabled:true},orderBy:[{displayOrder:'asc'},{displayName:'asc'}],
      include:{groups:{include:{group:true}}}}),
    definitions(tx,p.workspaceId)
  ]);
  return bindings.flatMap(b=>{
    const def=defs.find(d=>d.id===b.activityTypeId);
    if(!def||!b.creatorId) return [];
    try {
      return [{...b,resolved:configuredFields(def,b.fields)}];
    } catch(e){if(e instanceof RegistryError) return []; throw e;}
  });
}
export async function requestTypeCount(p:{id:string;workspaceId:string},contactId:string) {
  const org=await prisma.organizationPortal.findFirst({where:{portalId:p.id,enabled:true,organization:{...selectedOrganisation(p.workspaceId),members:{some:{contactId,revokedAt:null}}}},select:{id:true}});
  return (await approvedTypes(prisma,p,org?.id??'me')).length;
}
export async function resolveRequest(p:HostPortal,c:Customer,ref:string){
  const row=await prisma.serviceRequest.findUnique({where:{publicRef:ref},select:{organizationPortalId:true}});
  if(!row) throw miss();
  const oid=row.organizationPortalId||'me';
  await detail(p,c,oid,ref);
  return {oid,ref};
}
export async function customerDesk(p:HostPortal,c:Customer,oid:string,q:Input) {
  return prisma.$transaction(async tx=>{
    const org=await audience(tx,p,c,oid);
    const hasLogo=org.organizationId && await tx.customerOrganization.count({where:{id:org.organizationId,logoPng:{not:null}}});
    const rows=q.catalogue==="1"?[]:await tx.serviceRequest.findMany({where:{...visible(p,c,oid),...(q.scope==='mine'?{requesterContactId:c.contactId}:q.scope==='shared'&&oid!=='me'?{visibility:'ORGANIZATION'}:{})},include:requestInclude,orderBy:[q.sort==='created'?{createdAt:'desc'}:{updatedAt:'desc'},{publicRef:'asc'}]});
    const needle=typeof q.q==='string'?q.q.trim().toLowerCase().slice(0,160):'';
    const matching=rows.map(summary).filter(r=>!needle || r.title.toLowerCase().includes(needle) || r.ref.toLowerCase().includes(needle) || r.key.toLowerCase().includes(needle));
    const filtered=matching.filter(r=>!q.status || r.status===q.status);
    const start=q.cursor?filtered.findIndex(r=>r.ref===q.cursor)+1:0;if(q.cursor && !start)throw miss();
    const page=filtered.slice(start,start+20);
    const types=await approvedTypes(tx,p,oid);
    const articles=await liveArticles(tx,p.workspaceId,p.id);
    const docs=await tx.portalSlugReservation.findFirst({where:{directory:'DOCUMENTATION',portalId:p.id,expiresAt:null}});
    return {docsSlug:docs?.normalizedSlug,organization:{id:org.id,name:org.brandName,sharingDefault:org.sharingDefault,hasLogo:!!hasLogo},requests:page,next:start+20<filtered.length?page[page.length-1].ref:null,
      counts:matching.reduce<Record<string,number>>((acc,r)=>{acc[r.status]=(acc[r.status]||0)+1;return acc;},{}),
      types:types.map(b=>({slug:b.slug,name:b.displayName,description:b.description,icon:b.icon,groups:b.groups.map(({group:g})=>({id:g.id,name:g.name,description:g.description,icon:g.icon})),fields:b.resolved.map(f=>({key:f.fieldId,label:f.label,help:f.helpText,required:f.required,
        type:f.key==='SUMMARY'?'TEXT':f.key==='DESCRIPTION'?'TEXTAREA':f.type,
        options:f.options.filter(o=>f.optionIds.includes(o.id)).map(o=>({key:o.id,label:o.label}))})),version:b.approvedConfigVersion,revision:b.revision})),
      articles:articles.filter(a=>!needle || (a.title+' '+a.safeText).toLowerCase().includes(needle)).map(a=>({slug:a.slug,title:a.title}))};
  },{isolationLevel:'RepeatableRead'});
}
export async function helpArticle(p:HostPortal,c:Customer,oid:string,slug:string) {
  await audience(prisma,p,c,oid);
  const doc=(await liveArticles(prisma,p.workspaceId,p.id)).find(a=>a.slug===slug);
  if(!doc)throw miss();return {title:doc.title,body:doc.safeText};
}
const transitionInclude={
  activity:{select:{activityTypeId:true,currentStatusId:true,key:true,currentStatus:{select:{key:true,category:true,color:true}},reporter:{select:{fullName:true,email:true}}}},
  requestType:{select:{
    displayName:true,enabled:true,portalId:true,approvedConfigVersion:true,customerTransitionIds:true,statusMap:true,
    activityTypeId:true,icon:true,slug:true
  }},
  requester:{select:{email:true,linkedUser:{select:{fullName:true,email:true}}}},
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
  if (!binding.enabled || binding.portalId!==p.id || binding.activityTypeId!==row.activity.activityTypeId || !binding.customerTransitionIds.length) return [];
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
    const row=await tx.serviceRequest.findFirst({where:{...visible(p,c,oid),publicRef:ref},include:{...transitionInclude,messages:{where:{audience:'PUBLIC'},select:{id:true,body:true,authorKind:true,createdAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:6}}});
    if(!row)throw miss();
    const messages=row.messages.slice(0,5);
    return {...summary(row),type:row.requestType.displayName,typeIcon:row.requestType.icon,typeSlug:row.requestType.slug,answers:row.publicAnswers,messages,
      messagesNext:row.messages.length>5?messages[messages.length-1].id:null,
      transitions:(await allowedEdges(tx,p,c,row)).map(r=>({id:r.edge.id,label:r.label}))};
  },{isolationLevel:'RepeatableRead'});
}
function clientKey(key:unknown){if(typeof key!=='string'||!/^[A-Za-z0-9-]{16,100}$/.test(key))invalid('A valid submission key is required');return key;}
const digest=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
export async function createRequest(p:HostPortal,c:Customer,oid:string,key:unknown,v:Input) {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "PortalPolicy" WHERE id='INSTANCE' FOR UPDATE`;
    const org=await audience(tx,p,c,oid);
    const workspace=await tx.workspace.findUniqueOrThrow({where:{id:p.workspaceId},select:{visibility:true}});
    if(workspace.visibility!=='PRIVATE')throw new RegistryError(409,'Use a private workspace for support requests');
    const vis=sharing(v.visibility || org.sharingDefault),values=v.values;
    if(oid==='me' && vis!=='OWN')invalid('Personal requests are private');
    if(typeof values!=='object' || !values || Array.isArray(values))invalid('Invalid request answers');
    const entries=Object.entries(values).sort(([a],[b])=>a.localeCompare(b));
    const choiceKeys=Array.isArray(v.choices)?v.choices.filter(Boolean):[];
    if(v.offeringId || choiceKeys.length)throw new RegistryError(409,'Request settings changed. Refresh before submitting.');
    const submissionKey=digest([p.id,c.contactId,clientKey(key)]);
    const requestHash=digest([oid,v.typeSlug,v.configVersion,v.bindingRevision,entries,vis,undefined,[]]);
    const existing=await tx.serviceRequest.findUnique({where:{submissionKey}});
    if(existing){
      if(existing.requestHash!==requestHash)throw new RegistryError(409,'Submission key used for different answers');
      if(!await tx.serviceRequest.count({where:{...visible(p,c,oid),publicRef:existing.publicRef}})) throw miss();
      return {ref:existing.publicRef,replay:true};
    }
    const b=(await approvedTypes(tx,p,oid)).find(t=>t.slug===v.typeSlug);
    if(!b || b.approvedConfigVersion!==v.configVersion || b.revision!==v.bindingRevision)throw new RegistryError(409,'Request type changed. Refresh before submitting.');
    const answers:{label:string;value:string;role?:string}[]=[],mapped:Record<string,unknown>={};
    let title='';
    for(const [id,raw] of entries){
      const field=b.resolved.find(f=>f.fieldId===id);if(!field)invalid('Unapproved field');
      const value=raw;
      let display:string;
      if(field.type==='SINGLE_SELECT'||field.type==='MULTI_SELECT'){
        if(field.type==='MULTI_SELECT'?!Array.isArray(raw):typeof raw!=='string')invalid('Invalid selection');
        const keys=Array.isArray(raw)?raw:[raw];
        if(new Set(keys).size!==keys.length)invalid('Duplicate selection');
        display=keys.map(k=>{
          const o=field.options.find(o=>o.id===k&&field.optionIds.includes(o.id));
          if(!o)invalid('Invalid choice');
          return o.label;
        }).join(', ');
      }else{
        if(field.type==='TOGGLE'?typeof raw!=='boolean':typeof raw!=='string'&&!(field.type==='NUMBER'&&typeof raw==='number')) invalid('Invalid answer');
        display=String(raw);if(display.length>12000)invalid('Invalid answer');
        if((field.type==='TEXTAREA'||field.key==='DESCRIPTION')&&/\{\{|!\[|<\/?[a-z]/i.test(display))invalid('Use basic formatting only. Images and HTML are not supported.');
        if(field.key==='SUMMARY')title=text(display,'summary',250);
      }
      mapped[field.fieldId]=value;answers.push({label:field.label,value:display,...(['SUMMARY','DESCRIPTION'].includes(field.key)?{role:field.key}:{})});
    }
    if(!title)invalid('Summary is required');
    const {id:activityId}=await intake(tx,p.workspaceId,c.contactId,b,mapped,title);
      const row=await tx.serviceRequest.create({data:{activityId,submissionKey,sourceRevision:b.revision,organizationPortalId:oid==='me'?null:oid,requesterContactId:c.contactId,requestTypeId:b.id,originalRequestTypeId:b.id,originalSourceRevision:b.revision,sourceConfigVersion:b.approvedConfigVersion,requestHash,visibility:vis,publicSummary:title,publicAnswers:answers}});
      const native=await tx.activity.findUniqueOrThrow({where:{id:activityId},select:{priorityOption:{select:{key:true}}}});
      await beginClocks(tx,p.id,row.publicRef,native.priorityOption?.key || null,row.createdAt);
      await enqueue(tx,row.publicRef,'RECEIPT','CUSTOMER',c.contactId);
    return {ref:row.publicRef,replay:false};
  });
}
export async function appendMessage(tx:Tx,ref:string,authorKind:string,authorId:string,mode:string,key:unknown,raw:unknown){
  const body=text(raw,'message',10000),client=clientKey(key);
  if(/\{\{|!\[|<\/?[a-z]/i.test(body))invalid('Use basic formatting only. Images and HTML are not supported.');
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
      const agent=await deskNotificationRecipient(request.activity.workspaceId,request.activity.assigneeId);
      if(agent)await enqueue(tx,ref,'REPLY:'+message.id,'AGENT',agent);
    }
  }
}
export async function authorizeCustomerRequest(p:HostPortal,c:Customer,oid:string,ref:string){
  return prisma.$transaction(async tx=>{
    await validSession(tx,p,c);
    const row=await tx.serviceRequest.findFirst({where:{...visible(p,c,oid),publicRef:ref},select:{activityId:true,publicRef:true}});
    if(!row)throw miss();
    return row;
  },{isolationLevel:'RepeatableRead'});
}
export async function customerMessages(p:HostPortal,c:Customer,oid:string,ref:string,q:Input){
  await authorizeCustomerRequest(p,c,oid,ref);
  const cursor=typeof q.cursor==='string'?q.cursor:'';
  const anchor=cursor?await prisma.portalMessage.findFirst({where:{id:cursor,requestRef:ref,audience:'PUBLIC'},select:{id:true,createdAt:true}}):null;
  if(cursor && !anchor) throw miss();
  const rows=await prisma.portalMessage.findMany({
    where:{requestRef:ref,audience:'PUBLIC',...(anchor?{OR:[{createdAt:{lt:anchor.createdAt}},{createdAt:anchor.createdAt,id:{lt:anchor.id}}]}:{})},
    select:{id:true,body:true,authorKind:true,createdAt:true},
    orderBy:[{createdAt:'desc'},{id:'desc'}],
    take:11,
  });
  return {messages:rows.slice(0,10),next:rows.length>10?rows[9].id:null};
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
  const portal=await prisma.workspacePortal.findFirst({where:{id:pid,workspaceId:wid,type:'SERVICE_DESK',archivedAt:null},select:{id:true}});
  if(!portal || !(await isEligibleDeskUser(actor.userId,wid,'VIEW_ACTIVITIES')))throw new RegistryError(403,'Service agent access required');
}

const queueScope=(wid:string,pid:string)=>({activity:{workspaceId:wid,archivedAt:null,deletedAt:null},requestType:{portalId:pid}});
export async function agentQueue(wid:string,pid:string,actor:Actor,q:Input={}){
  await requireAgent(wid,pid,actor);
  return queueRows(queueScope(wid,pid),actor,q,typeof q.filter==='string'?q.filter:'All',{});
}
async function queueRows(scope:Prisma.ServiceRequestWhereInput,actor:Actor,q:Input,filter:string,extra:Record<string,Prisma.ServiceRequestWhereInput>){
  const filters=queueFilters(actor.userId,extra);
  if(!Object.hasOwnProperty.call(filters,filter))invalid('Unknown queue');
  scope=queueSearch(scope,q);
  const where={AND:[scope,filters[filter]]};
  const cursor=typeof q.cursor==='string'?q.cursor:undefined;
  if(cursor && !await prisma.serviceRequest.count({where:{...where,publicRef:cursor}}))throw miss();
  const rows=await prisma.serviceRequest.findMany({where,...(cursor?{cursor:{publicRef:cursor},skip:1}:{}),include:{...requestInclude,requestType:{select:{statusMap:true,displayName:true,portalId:true,icon:true,color:true}},requester:{select:{email:true}},audience:{select:{brandName:true,portalId:true}},activity:{select:{key:true,assigneeId:true,assignee:{select:{id:true,fullName:true,email:true}},currentStatus:{select:{key:true,name:true,category:true,color:true}}}},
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
  const projectClock = clockProjection();
  const page=rows.slice(0,50);
  return {counts,next:rows.length>50?page[49].publicRef:null,requests:page.map(r=>({...summary(r),status:r.activity.currentStatus.name,statusCategory:r.activity.currentStatus.category,statusColor:r.activity.currentStatus.color,activityId:r.activityId,requestType:r.requestType.displayName,requestTypeIcon:r.requestType.icon,requestTypeColor:r.requestType.color,requester:r.requester.email,assignee:r.activity.assignee?.fullName||r.activity.assignee?.email||'Unassigned',assigneeUser:r.activity.assignee?{id:r.activity.assignee.id,email:r.activity.assignee.email,fullName:r.activity.assignee.fullName}:null,portalId:r.requestType.portalId,activityKey:r.activity.key,organization:r.audience?.brandName||'Personal',mine:r.activity.assigneeId===actor.userId,unassigned:!r.activity.assigneeId,
    clocks:r.clocks.filter((c,i,all)=>all.findIndex(x=>x.policyId===c.policyId)===i).map(c=>{
      const clock=projectClock(c);
      return {...clock,id:c.id,field:c.policy.field.name,goal:c.goal,number:c.number,
        remaining:clock.remainingSeconds,notices:c.notices};
    })}))};
}
export async function agentThread(wid:string,pid:string,actor:Actor,ref:string){
  await requireAgent(wid,pid,actor);
  const r=await prisma.serviceRequest.findFirst({where:{...queueScope(wid,pid),publicRef:ref},include:{activity:{select:{id:true,key:true,comments:{where:{deletedAt:null},select:{id:true,body:true,createdAt:true,updatedAt:true,author:{select:{id:true,fullName:true,email:true}}}}}},messages:{where:{audience:'PUBLIC'},orderBy:{createdAt:'asc'},select:{id:true,audience:true,body:true,authorKind:true,authorId:true,createdAt:true}}}});
  if(!r)throw miss();
  const agentIds=[...new Set(r.messages.filter(m=>m.authorKind==='AGENT').map(m=>m.authorId))];
  const contactIds=[...new Set(r.messages.filter(m=>m.authorKind==='CUSTOMER').map(m=>m.authorId))];
  const [agents,contacts]=await Promise.all([
    agentIds.length?prisma.user.findMany({where:{id:{in:agentIds}},select:{id:true,fullName:true,email:true}}):Promise.resolve([]),
    contactIds.length?prisma.portalContact.findMany({where:{id:{in:contactIds}},select:{id:true,email:true,linkedUser:{select:{fullName:true,email:true}}}}):Promise.resolve([]),
  ]);
  const agentName=new Map(agents.map(u=>[u.id,(u.fullName||'').trim()||u.email||'Agent']));
  const contactName=new Map(contacts.map(c=>[c.id,(c.linkedUser?.fullName||'').trim()||c.email||'Customer']));
  const publicMessages=r.messages.map(m=>({
    id:m.id,body:m.body,createdAt:m.createdAt,updatedAt:m.createdAt,isEdited:false,audience:'PUBLIC' as const,authorKind:m.authorKind,
    author:{id:m.authorId,name:m.authorKind==='AGENT'?agentName.get(m.authorId)||'Agent':contactName.get(m.authorId)||'Customer'},
  }));
  const internalNotes=r.activity.comments.map(note=>({
    id:note.id,body:note.body,createdAt:note.createdAt,updatedAt:note.updatedAt,isEdited:+note.updatedAt>+note.createdAt,audience:'INTERNAL' as const,authorKind:'AGENT' as const,
    author:{id:note.author.id,name:(note.author.fullName||'').trim()||note.author.email||'Unknown'},
  }));
  return {
    activityId:r.activityId,
    activityKey:r.activity.key,
    messages:[...publicMessages,...internalNotes].sort((a,b)=>+a.createdAt-+b.createdAt),
    answers:r.publicAnswers,
  };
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
    if(!r || !(await isEligibleDeskUser(actor.userId,wid,'EDIT_ACTIVITIES')))throw miss();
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
  if(!portals.length)return {requests:[],counts:{},next:null,setup:'Create a service portal in workspace settings.'};
  await requireAgent(wid,portals[0].id,actor);
  const ids=portals.map(p=>p.id);
  const scope:Prisma.ServiceRequestWhereInput={activity:{AND:[{workspaceId:wid,archivedAt:null,deletedAt:null},config.activity]},
    requestType:{portalId:{in:ids}},...(config.typeIds.length?{requestTypeId:{in:config.typeIds}}:{})};
  return queueRows(scope,actor,q,filter,await queueStatuses(ids));
}
export async function queueStatuses(ids:string[]){
  const bindings=await prisma.portalRequestType.findMany({where:{portalId:{in:ids}},select:{id:true,statusMap:true}});
  function withStatus(labels:string[]):Prisma.ServiceRequestWhereInput {
    return {OR:bindings.map(binding=>{
      const fallback=labels.includes('In review');
      const keys=Object.entries((binding.statusMap||{}) as Record<string,string>)
        .filter(([,label])=>labels.includes(label)!==fallback).map(([key])=>key);
      return {requestTypeId:binding.id,activity:{currentStatus:{key:fallback?{notIn:keys}:{in:keys}}}};
    })};
  }
  return {Open:withStatus(['Open','In progress','Waiting for you','In review']),'Waiting for customer':withStatus(['Waiting for you'])};
}
export async function workspaceTypes(wid:string,actor:Actor){
  
  const portals=await prisma.workspacePortal.findMany({where:{workspaceId:wid,type:'SERVICE_DESK',archivedAt:null},select:{id:true}});
  if(!portals.length)return [];
  await requireAgent(wid,portals[0].id,actor);
  return prisma.portalRequestType.findMany({where:{portalId:{in:portals.map(p=>p.id)},enabled:true},select:{id:true,displayName:true,portal:{select:{name:true}}}});
}

export function queueFilters(userId:string,extra:Record<string,Prisma.ServiceRequestWhereInput>){
  const filters:Record<string,Prisma.ServiceRequestWhereInput>={All:{},...extra,Mine:{activity:{assigneeId:userId}},Unassigned:{activity:{assigneeId:null}},
    'At risk':{clocks:{some:{endedAt:null,state:'RUNNING',breachedAt:null,notices:{some:{kind:'WARNING'}}}}},Breached:{clocks:{some:{breachedAt:{not:null}}}}};
  return filters;
}
export function queueSearch(scope:Prisma.ServiceRequestWhereInput,q:Input){
  const term=typeof q.search==='string'?q.search.trim().slice(0,120):'';
  if(term){
    const match={contains:term,mode:'insensitive' as const};
    scope={AND:[scope,{OR:[{publicSummary:match},{activity:{key:match}},{audience:{brandName:match}},{requestType:{displayName:match}},{requester:{email:match}}]}]};
  }
  return scope;
}
export const staffQueueSource:WorkspaceQueueScope=(...args)=>resolveQueue(...args);
