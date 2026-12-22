import {createHash} from 'node:crypto';
import type {Prisma,PortalSlaCycle} from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {activityDetailPath} from '../../../platform/routing/canonical-path.js';
import {clockProjection} from '../../../shared/utils/service-time.js';
import {isEligibleDeskUser} from './desk-staff.js';
import {queueFilters,queueSearch,queueStatuses,staffQueueSource} from './support.js';
import {invalid,RegistryError,text} from './validation.js';

type Scope = Prisma.ServiceRequestWhereInput;
type Cycle = Pick<PortalSlaCycle,'policyId'|'goal'|'state'|'dueAt'|'breachedAt'|'endedAt'>;
type Rank = {time:number; workspaceId:string; publicRef:string};
const missing=():never=>{throw new RegistryError(404,'Desk or queue unavailable')};
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
export const compareRank=(a:Rank,b:Rank)=>a.time-b.time||cmp(a.workspaceId,b.workspaceId)||cmp(a.publicRef,b.publicRef);

export function todayBounds(now:Date,zone:string):{timeZone:string;from:Date;to:Date} {
  let fmt:Intl.DateTimeFormat;
  try {fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})}
  catch {return todayBounds(now,'UTC') as {timeZone:string;from:Date;to:Date}}
  const today=fmt.format(now);
  // Locate local day boundaries independently, including days with offset changes.
  function boundary(next:boolean){
    let lo=+now-36*3600000, hi=+now+36*3600000;
    while(hi-lo>1){
      const mid=Math.floor((lo+hi)/2), day=fmt.format(mid);
      if(day<today||(next&&day===today))lo=mid;else hi=mid;
    }
    return new Date(hi);
  }
  return {timeZone:zone,from:boundary(false),to:boundary(true)};
}

async function deskScope(userId:string,q:Record<string,string>){
  if(q.queue&&!q.workspace)invalid('Queue requires workspace');
  const desks=await prisma.workspacePortal.findMany({
    where:{type:'SERVICE_DESK',archivedAt:null,workspace:{lifecycleStatus:'ACTIVE',
      ...(q.workspace?{OR:[{id:q.workspace},{slug:{equals:q.workspace,mode:'insensitive'}}]}:{})}},
    select:{id:true,workspaceId:true,workspace:{select:{slug:true}}}
  });
  const ids=[...new Set(desks.map(d=>d.workspaceId))], allowed=new Set<string>();
  for(let i=0;i<ids.length;i+=6){
    await Promise.all(ids.slice(i,i+6).map(async id=>{
      if(await isEligibleDeskUser(userId,id,'VIEW_ACTIVITIES'))allowed.add(id);
    }));
  }
  if(!allowed.size||(q.workspace&&allowed.size!==1))missing();
  const eligible=desks.filter(d=>allowed.has(d.workspaceId));
  const and:Scope[]=[{OR:eligible.map(d=>({activity:{workspaceId:d.workspaceId,deletedAt:null,archivedAt:null},
    requestType:{portalId:d.id,portal:{archivedAt:null}}}))}];
  if(q.queue){
    const workspaceId=eligible[0].workspaceId;
    const boards=await prisma.board.findMany({where:{workspaceId,type:'QUEUE',archived:false,
      OR:[{id:q.queue},{name:{equals:q.queue,mode:'insensitive'}}]},select:{id:true},take:2});
    if(boards.length!==1)missing();
    const board=await staffQueueSource(workspaceId,boards[0].id,userId).catch((err:unknown)=>{
      if(err && typeof err==='object' && 'statusCode' in err && Number(err.statusCode)<500)missing();
      throw err;
    });
    and.push({activity:board.activity,...(board.typeIds.length?{requestTypeId:{in:board.typeIds}}:{})});
  }
  const extra=['Open','Waiting for customer'].includes(q.filter)?await queueStatuses(eligible.map(d=>d.id)):{};
  const filters=queueFilters(userId,extra);
  if(!Object.hasOwnProperty.call(filters,q.filter))invalid('Unknown queue filter');
  and.push(filters[q.filter]);
  if(q.assignment==='mine')and.push(filters.Mine);
  if(q.assignment==='unassigned')and.push(filters.Unassigned);
  if(q.status)and.push({activity:{currentStatus:{OR:['name','key'].map(k=>({[k]:{equals:q.status,mode:'insensitive'}}))}}});
  return queueSearch({AND:and},q);
}

// Input is ordered by descending cycle number. A superseded cycle cannot win.
export function rankTime(cycles:Cycle[],goal:string,state:string,now:Date,updated:Date,from?:Date,to?:Date){
  const seen=new Set<string>();
  const current=cycles.filter(c=>{
    if(seen.has(c.policyId))return false;
    seen.add(c.policyId);
    return c.goal===goal;
  });
  if(state==='MISSING')return !current.length&&!from&&!to?-updated:null;
  if(state==='ANY'&&!from&&!to)return -updated;
  let earliest=Infinity;
  for(const c of current){
    if((from&&(!c.dueAt||c.dueAt<from))||(to&&(!c.dueAt||c.dueAt>=to)))continue;
    if(state==='UPCOMING'){
      if(c.state==='RUNNING'&&!c.breachedAt&&!c.endedAt&&c.dueAt&&c.dueAt>now)earliest=Math.min(earliest,+c.dueAt);
    }else if(state==='ANY'||state===c.state||(state==='BREACHED'&&c.breachedAt)||
      (state==='FINISHED'&&c.endedAt)||(state==='DUE'&&c.state==='RUNNING'&&c.dueAt&&c.dueAt<=now))return -updated;
  }
  return isFinite(earliest)?earliest:null;
}

export function readCursor(value:string,hash:string):Rank {
  try{
    const c=JSON.parse(Buffer.from(value,'base64url').toString());
    if(c.hash===hash&&Number.isFinite(c.time)&&typeof c.workspaceId==='string'&&typeof c.publicRef==='string')return c;
  }catch{}
  return invalid('Invalid cursor or changed filters');
}
export function guardSize(n:number){
  if(n>5000)throw new RegistryError(503,'More than 5000 matching requests. Narrow the workspace, queue or time range.');
}
export async function searchStaffRequests(userId:string,input:Record<string,unknown>){
  const q:Record<string,string>={goal:'response',clockState:'UPCOMING',filter:'All',assignment:'any'};
  for(const [key,v] of Object.entries(input)){
    if(!['workspace','queue','goal','clockState','search','status','filter','assignment','dueFrom','dueTo','today','limit','cursor'].includes(key))invalid('Unknown search option');
    q[key]=text(v,key,key==='cursor'?1024:120);
  }
  const limit=Number(q.limit||5),now=new Date();
  if(!Number.isInteger(limit)||limit<1||limit>20)invalid('Limit must be 1–20');
  if(!['mine','any','unassigned'].includes(q.assignment)||!['response','resolution'].includes(q.goal)||
    !['UPCOMING','ANY','MISSING','RUNNING','PAUSED','FINISHED','BREACHED','MET','EXCLUDED','UNANSWERED','DUE'].includes(q.clockState))invalid('Invalid assignment, goal or clock state');
  if(q.today&&!['true','false'].includes(q.today))invalid('Invalid today flag');
  const where=await deskScope(userId,q);
  const today=q.today==='true'||q.dueFrom==='today'||q.dueTo==='today';
  if(today&&[q.dueFrom,q.dueTo].some(v=>v&&v!=='today'))invalid('Use today or explicit bounds');
  const zone=(await prisma.instanceSettings.findUnique({where:{id:"INSTANCE"},select:{defaultTimezone:true}}))?.defaultTimezone||'UTC';
  const bounds=todayBounds(now,zone);
  const date=(s:string)=>!s?undefined:/T.*(Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s))?new Date(s):invalid('Use an ISO timestamp with offset');
  const from=today?bounds.from:date(q.dueFrom),to=today?bounds.to:date(q.dueTo);
  if(from&&to&&from>=to)invalid('Invalid due range');
  const {cursor,limit:_,...rest}=q;
  const filters={...rest,timeZone:bounds.timeZone,from:from??null,to:to??null};
  const hash=createHash('sha256').update(JSON.stringify([userId,Object.entries(filters).sort()])).digest('hex');
  const after=cursor?readCursor(cursor,hash):null;
  const goal=q.goal==='response'?'FIRST_RESPONSE':'RESOLUTION';
  const ranked:Rank[]=[];
  let last:string|undefined;
  const prefilter:Scope=q.clockState==='UPCOMING'?{clocks:{some:{goal,state:'RUNNING',endedAt:null,breachedAt:null,dueAt:{gt:now,gte:from,lt:to}}}}:{};
  for(;;){
    const batch:{publicRef:string;updatedAt:Date;activity:{workspaceId:string};clocks:Cycle[]}[]=await prisma.serviceRequest.findMany({
      where:{AND:[where,prefilter],...(last?{publicRef:{gt:last}}:{})},take:500,orderBy:{publicRef:'asc'},
      select:{publicRef:true,updatedAt:true,activity:{select:{workspaceId:true}},clocks:{orderBy:{number:'desc'},
        select:{policyId:true,goal:true,state:true,dueAt:true,breachedAt:true,endedAt:true}}}
    });
    for(const r of batch){
      const time=rankTime(r.clocks,goal,q.clockState,now,r.updatedAt,from,to);
      if(time!==null)ranked.push({time,workspaceId:r.activity.workspaceId,publicRef:r.publicRef});
      guardSize(ranked.length);
    }
    if(batch.length<500)break;
    last=batch[batch.length-1].publicRef;
  }
  const sorted=ranked.sort(compareRank).filter(r=>!after||compareRank(r,after)>0);
  const page=sorted.slice(0,limit);
  const rows=await prisma.serviceRequest.findMany({where:{AND:[where],publicRef:{in:page.map(r=>r.publicRef)}},
    select:{publicRef:true,publicSummary:true,requestType:{select:{portalId:true,displayName:true}},activity:{select:{
      key:true,workspaceId:true,workspace:{select:{slug:true}},currentStatus:{select:{name:true}},assignee:{select:{fullName:true,email:true}}
    }},clocks:{orderBy:{number:'desc'}}}});
  const project=clockProjection(now);
  const requests=page.flatMap(rank=>{
    const r=rows.find(row=>row.publicRef===rank.publicRef);
    if(!r)return [];
    const a=r.activity;
    return [{workspaceId:a.workspaceId,workspaceKey:a.workspace.slug,portalId:r.requestType.portalId,activityKey:a.key,
      publicRef:r.publicRef,summary:r.publicSummary,status:a.currentStatus.name,requestType:r.requestType.displayName,
      assignee:a.assignee?.fullName||a.assignee?.email||null,staffPath:activityDetailPath(a.workspace.slug,a.key),
      clocks:r.clocks.filter((c,i,list)=>list.findIndex(x=>x.policyId===c.policyId)===i).map(c=>({goal:c.goal,...project(c)}))}];
  });
  return {requests,filters,next:sorted.length>limit?Buffer.from(JSON.stringify({...page[limit-1],hash})).toString('base64url'):null};
}
