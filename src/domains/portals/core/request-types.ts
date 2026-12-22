import { randomUUID } from 'node:crypto';
import type { Prisma, ActivityStatus } from '@prisma/client';
import { invalid, RegistryError, text } from './validation.js';
import { isEligibleDeskUser } from './desk-staff.js';

type Tx = Prisma.TransactionClient;
type Input = Record<string,unknown>;
type Edge = {id:string;from:ActivityStatus;to:ActivityStatus};
type ListEdges = (tx:Tx,wid:string,typeId:string)=>Promise<Edge[]>;
const icons = new Set('LifeBuoy Circle Square CheckSquare ListTodo FileText Bookmark Bug Wrench Package Settings Database Server Flag AlertCircle AlertTriangle XCircle CheckCircle Info Clock Hourglass TrendingUp Target Zap Activity User Users UserPlus Shield Lock Unlock MessageSquare Mail Phone Bell BellRing Inbox File FileCheck Folder Archive Layers Copy GitBranch GitMerge Repeat RotateCw RefreshCw ArrowRight Star Heart Sparkles Award Trophy'.split(' '));
const supported = new Set(['TEXT','TEXTAREA','NUMBER','TOGGLE','DATE','SINGLE_SELECT','MULTI_SELECT']);
const reserved = new Set(['PARENT','REPORTER','CREATOR','ASSIGNEE','PRIORITY','STATUS','VERSION','PRODUCT','SERVICE','ORGANIZATION','ORGANISATION','REQUEST_TYPE']);
const optional = (x:unknown,max:number) => x==null||x===''?'':text(x,'text',max);
function ids(x:unknown) {
  if (!Array.isArray(x)||x.some(v=>typeof v!=='string')||new Set(x).size!==x.length) invalid('Check the selected items');
  return x as string[];
}
function colour(value:unknown) {
  const next=typeof value==='string'&&value?value:'#111827';
  if(!/^#[0-9A-Fa-f]{6}$/.test(next)) invalid('Select a colour');
  return next;
}

export async function definitions(tx:Tx,wid:string) {
  const workspace=await tx.workspace.findUniqueOrThrow({where:{id:wid},select:{screenSchemeId:true,activityTypeSchemeId:true,ownerUserId:true}});
  if(!workspace.screenSchemeId || !workspace.activityTypeSchemeId) return [];
  const [screens,summary]=await Promise.all([
    tx.screenAssignment.findMany({
      where:{screenSchemeId:workspace.screenSchemeId,activityType:{assignments:{some:{schemeLevel:{schemeId:workspace.activityTypeSchemeId}}}}},
      select:{activityType:{select:{id:true,name:true,icon:true,color:true,key:true}},screen:{select:{fields:{
        orderBy:{orderIndex:'asc'},select:{required:true,field:{select:{id:true,key:true,type:true,name:true,
          options:{orderBy:{orderIndex:'asc'},select:{id:true,label:true}}}}}
      }}}}
    }),
    tx.fieldDefinition.findUniqueOrThrow({where:{key:'SUMMARY'},select:{id:true,key:true,name:true,type:true}})
  ]);
  return screens.filter(s=>!['SUBTASK','SUB_TASK'].includes(s.activityType.key)).map(s=>({
    ...s.activityType, owner:workspace.ownerUserId,
    fields:[{...summary,required:true,options:[] as {id:string;label:string}[]},...s.screen.fields
      .filter(({field:f})=>f.key!=='SUMMARY'&&!reserved.has(f.key)&&(supported.has(f.type)||f.key==='DESCRIPTION'))
      .map(({field,required})=>({...field,required}))]
  }));
}
type Definition=Awaited<ReturnType<typeof definitions>>[number];
export function configuredFields(def:Definition,raw:unknown) {
  if(!Array.isArray(raw)||!raw.length||raw.length>def.fields.length) invalid('Select fields for this request');
  const seen=new Set<string>();
  const result=raw.map((row,index)=>{
    const f=def.fields.find(f=>f.id===row?.fieldId);
    if(!f||seen.has(f.id)) invalid('A field is duplicated or unavailable on this screen');
    seen.add(f.id);
    const optionIds=ids(row.optionIds??[]);
    if(optionIds.some(id=>!f.options.some(o=>o.id===id))) invalid('Reload the options for '+f.name);
    const required=f.required||row.required===true;
    if(required && ['SINGLE_SELECT','MULTI_SELECT'].includes(f.type)&&!optionIds.length) invalid('Select options for '+f.name);
    return {fieldId:f.id,position:index,key:f.key,type:f.type,sourceName:f.name,label:optional(row.label,200)||f.name,
      helpText:optional(row.helpText,1000),required,optionIds,options:f.options};
  });
  for(const f of def.fields) if(f.required&&!seen.has(f.id)) invalid('Include '+f.name);
  return result;
}
export async function deskDefinitions(tx:Tx,wid:string,pid:string,list:ListEdges) {
  const [groups,types,defs]=await Promise.all([
    tx.portalRequestGroup.findMany({where:{portalId:pid},orderBy:{name:'asc'}}),
    tx.portalRequestType.findMany({where:{portalId:pid},orderBy:{displayName:'asc'},include:{groups:true}}),
    definitions(tx,wid)
  ]);
  return {groups,types:types.map(t=>{
    const def=defs.find(d=>d.id===t.activityTypeId);
    const base={id:t.id,name:t.displayName,description:t.description,icon:t.icon,color:t.color,activityTypeId:t.activityTypeId,
      revision:t.revision,groupIds:t.groups.map(g=>g.groupId),enabled:t.enabled,transitionIds:t.customerTransitionIds};
    try {if(def) return {...base,fields:configuredFields(def,t.fields),repair:false};}
    catch(error){if(!(error instanceof RegistryError)) throw error;}
    return {...base,fields:[],repair:true};
  }),activityTypes:await Promise.all(defs.map(async ({owner,...def})=>({...def,edges:(await list(tx,wid,def.id))
    .map(e=>({id:e.id,from:e.from.name,to:e.to.name}))})))};
}
export async function saveConfiguration(tx:Tx,wid:string,portalId:string,v:Input,list:ListEdges,defaults:Record<string,string>) {
  const id=v.id?text(v.id,'id'):undefined;
  if(v.action==='requestGroup'||v.action==='requestType'){
    if(!icons.has(String(v.icon))) invalid('Select an icon');
  }
  if(v.action==='requestGroup'){
    const data={name:text(v.name,'name'),icon:text(v.icon,'icon'),description:optional(v.description,500)};
    let groupId=id;
    if(id){
      if(!(await tx.portalRequestGroup.updateMany({where:{id,portalId},data})).count) invalid('Group unavailable');
    }else groupId=(await tx.portalRequestGroup.create({data:{...data,portalId}})).id;
    if(!groupId) invalid('Group unavailable');
    if(v.typeIds!=null){
      const typeIds=ids(v.typeIds);
      if(await tx.portalRequestType.count({where:{portalId,id:{in:typeIds}}})!==typeIds.length) invalid('Select request types from this desk');
      const previous=await tx.portalRequestMembership.findMany({where:{groupId},select:{typeId:true}});
      await tx.portalRequestMembership.deleteMany({where:{groupId}});
      if(typeIds.length) await tx.portalRequestMembership.createMany({data:typeIds.map(typeId=>({groupId,typeId}))});
      const affected=[...new Set([...previous.map(row=>row.typeId),...typeIds])];
      for(const typeId of affected){
        const row=await tx.portalRequestType.findFirst({where:{id:typeId,portalId}});
        if(!row) continue;
        const revision=row.revision+1;
        await tx.portalRequestType.update({where:{id:typeId},data:{revision}});
        const config=await tx.portalRequestType.findUniqueOrThrow({where:{id:typeId},include:{groups:true}});
        await tx.portalRequestRevision.create({data:{typeId,revision,config:JSON.parse(JSON.stringify(config))}});
      }
    }
    return;
  }
  const old=id?await tx.portalRequestType.findFirst({where:{id,portalId}}):null;
  if(id&&(!old||v.revision!==old.revision)) throw new RegistryError(409,'Request type changed. Refresh before editing.');
  const revision=(old?.revision??0)+1;
  const typeId=old?.id??randomUUID();
  if(v.action==='requestType'){
    const def=(await definitions(tx,wid)).find(d=>d.id===v.activityTypeId);
    if(!def) invalid('Select a workspace activity type');
    const fields=configuredFields(def,v.fields);
    const edges=await list(tx,wid,def.id);
    const shown=ids(v.workflowIds),selected=ids(v.transitionIds);
    if(shown.length!==edges.length||edges.some(e=>!shown.includes(e.id))||selected.some(k=>!shown.includes(k)))
      throw new RegistryError(409,'Workflow changed. Reload the request type.');
    const creatorId=old?.creatorId && await isEligibleDeskUser(old.creatorId,wid,'CREATE_ACTIVITIES')?old.creatorId:def.owner;
    if(!await isEligibleDeskUser(creatorId,wid,'CREATE_ACTIVITIES')) invalid('The workspace owner cannot create activities');
    const displayName=text(v.name,'request type');
    const statusMap:Record<string,string>={...defaults,...(old?.statusMap as Record<string,string>??{})};
    for(const e of edges) for(const s of [e.from,e.to]) statusMap[s.key]??='In review';
    const data={displayName,revision,icon:text(v.icon,'icon'),color:colour(v.color),description:optional(v.description,500),
      activityTypeId:def.id,fields,customerTransitionIds:selected,creatorId,statusMap,
      approvedConfigVersion:(old?.approvedConfigVersion??0)+1};
    if(old) await tx.portalRequestType.update({where:{id:typeId},data});
    else {
      const stem=displayName.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,55).replace(/^-|-$/g,'')||'request';
      const used=await tx.portalRequestType.count({where:{portalId,slug:stem}});
      await tx.portalRequestType.create({data:{...data,id:typeId,portalId,category:'',slug:used?stem+'-'+typeId.slice(0,8):stem}});
    }
  }else{
    if(!old) invalid('Select a request type');
    if(v.action==='requestEnabled' && typeof v.enabled!=='boolean') invalid('Select enabled state');
    await tx.portalRequestType.update({where:{id:typeId},data:{revision,...(typeof v.enabled==='boolean'&&v.action==='requestEnabled'?{enabled:v.enabled}:{})}});
  }
  if(v.action!=='requestEnabled'){
    const groupIds=ids(v.groupIds);
    if(await tx.portalRequestGroup.count({where:{portalId,id:{in:groupIds}}})!==groupIds.length) invalid('Select groups from this desk');
    await tx.portalRequestMembership.deleteMany({where:{typeId}});
    if(groupIds.length) await tx.portalRequestMembership.createMany({data:groupIds.map(groupId=>({groupId,typeId}))});
  }
  const config=await tx.portalRequestType.findUniqueOrThrow({where:{id:typeId},include:{groups:true}});
  await tx.portalRequestRevision.create({data:{typeId,revision,config:JSON.parse(JSON.stringify(config))}});
}
