import { type Calendar, type ClockSnapshot, day, intervals, formatter, elapsedSeconds,  } from '../../../shared/utils/service-time.js';
export { elapsedSeconds } from '../../../shared/utils/service-time.js';
import { enqueue } from './delivery.js';
import { deskNotificationRecipient, isEligibleDeskUser } from './desk-staff.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { change, type Actor } from './registry.js';
import { calendar, matchSlaTargets } from './sla-rules.js';
import { invalid, text } from './validation.js';

type Tx=Prisma.TransactionClient;
export function serviceDeadline(start:Date,seconds:number,cal:Calendar|null){
  if(!cal)return new Date(+start+seconds*1000);
  let remaining=seconds*1000;
  if(!remaining)return start;
  const f=formatter(cal.zone);
  for(let d=Math.floor(+start/day)*day,i=0;i<3660;d+=day,i++){
    for(const [a,b] of intervals(d,cal,f)){const left=Math.max(+start,a);if(left>=b)continue;if(remaining<=b-left)return new Date(left+remaining);remaining-=b-left;}
  }
  invalid('The target exceeds the working calendar horizon');
}
export function policy(wid:string,pid:string,actor:Actor,match:string|undefined,input:Record<string,unknown>){
  return change(wid,pid,actor,match,'PORTAL_SLA_POLICY',async(tx,p)=>{
    if(p.type!=='SERVICE_DESK')invalid('Choose a service desk');
    const field=await tx.fieldDefinition.findFirst({where:{id:text(input.fieldId,'SLA field'),type:'SLA'}});
    if(!field)invalid('Choose a native SLA field');
    if(input.goal!=='FIRST_RESPONSE' && input.goal!=='RESOLUTION')invalid('Choose a goal');
    const minutes=Number(input.minutes);if(!Number.isInteger(minutes)||minutes<1||minutes>525600)invalid('Invalid fallback target');
    const t=input.targets??{};if(typeof t!=='object' || !t || Array.isArray(t) || Object.values(t).some(n=>!Number.isInteger(n)||n<1||n>525600))invalid('Invalid priority target');
    if(input.business===true)await calendar(tx);
    const data={goal:input.goal,minutes,business:input.business===true,targets:t as Prisma.InputJsonObject,active:input.active!==false};
    const saved=await tx.portalSlaPolicy.upsert({where:{portalId_fieldId:{portalId:pid,fieldId:field.id}},create:{portalId:pid,fieldId:field.id,...data},update:{...data,revision:{increment:1}}});
    await tx.portalSlaRevision.create({data:{policyId:saved.id,version:saved.revision,settings:data,actorId:actor.userId}});
    return {};
  });
}
export async function beginClocks(tx:Tx,pid:string,ref:string,priority:string|null,at:Date,reopen?:string[]){
  const policies=await tx.portalSlaPolicy.findMany({where:{portalId:pid,active:true},include:{field:{select:{name:true}}}});
  const request=await tx.serviceRequest.findUnique({where:{publicRef:ref},select:{requestTypeId:true,organizationPortalId:true}});
  if (!request) return;
  const matched = await matchSlaTargets(tx,pid,{
    requestTypeId:request.requestTypeId,
    priorityKey:priority,
    organizationPortalId:request.organizationPortalId,
  });
  const needsBusiness = matched.response?.business || matched.resolution?.business;
  const cal=needsBusiness?await calendar(tx):null;
  for(const p of policies){
    if(reopen && !reopen.includes(p.goal))continue;
    const last=reopen?await tx.portalSlaCycle.findFirst({where:{requestRef:ref,policyId:p.id},orderBy:{number:'desc'}}):null;
    if(last && (!last.endedAt || (p.goal==='FIRST_RESPONSE' && last.state!=='EXCLUDED')))continue;
    const ruleHit=p.goal==='FIRST_RESPONSE'?matched.response:matched.resolution;
    if (!ruleHit) continue;
    const {minutes,business}=ruleHit;
    const snap:ClockSnapshot&{ruleId?:string;ruleName?:string}={
      minutes,
      calendar:business?cal:null,
      fieldName:p.field.name,
      revision:ruleHit?.revision ?? p.revision,
      ...(ruleHit?{ruleId:ruleHit.ruleId,ruleName:ruleHit.ruleName}:{}),
    };
    await tx.portalSlaCycle.create({data:{requestRef:ref,policyId:p.id,number:(last?.number || 0)+1,goal:p.goal,snapshot:snap,nextWakeAt:serviceDeadline(at,minutes*48,snap.calendar),startedAt:at,runningFrom:at,remainingSeconds:minutes*60,dueAt:serviceDeadline(at,minutes*60,snap.calendar),state:'RUNNING'}});
  }
}
export async function clockEvent(tx:Tx,ref:string,event:string,at:Date){
  await tx.$queryRaw`SELECT "publicRef" FROM "ServiceRequest" WHERE "publicRef"=${ref} FOR UPDATE`;
  if(event==='REOPEN' || event==='REOPEN_CANCELLED'){
    const req=await tx.serviceRequest.findUniqueOrThrow({where:{publicRef:ref},include:{requestType:true,activity:{select:{priorityOption:{select:{key:true}}}}}});
    await beginClocks(tx,req.requestType.portalId,ref,req.activity.priorityOption?.key || null,at,event==='REOPEN'?['RESOLUTION']:['RESOLUTION','FIRST_RESPONSE']);
    return;
  }
  const cycles=await tx.portalSlaCycle.findMany({where:{requestRef:ref,endedAt:null}});
  for(const c of cycles){
    const snap=c.snapshot as unknown as ClockSnapshot;
    const finish=event==='RESOLVED'||event==='CANCELLED'||(event==='AGENT_REPLY'&&c.goal==='FIRST_RESPONSE');
    const pause=event==='WAITING'&&c.goal==='RESOLUTION'&&c.state!=='PAUSED';
    if(finish || pause){
      const late=c.breachedAt || (c.dueAt&&at>c.dueAt?c.dueAt:null);
      const remaining=c.remainingSeconds-(c.runningFrom?elapsedSeconds(c.runningFrom,at,snap.calendar):0);
      await tx.portalSlaCycle.update({where:{id:c.id},data:{remainingSeconds:Math.ceil(remaining),breachedAt:late,runningFrom:null,nextWakeAt:null,
        ...(finish?{endedAt:at,state:event==='CANCELLED'?'EXCLUDED':event==='RESOLVED'&&c.goal==='FIRST_RESPONSE'?'UNANSWERED':late?'BREACHED':'MET'}:{dueAt:null,state:'PAUSED'})}});
    }else if(c.state==='PAUSED' && ['ACTIVE','CUSTOMER_REPLY'].includes(event)){
      await tx.portalSlaCycle.update({where:{id:c.id},data:{state:'RUNNING',runningFrom:at,nextWakeAt:serviceDeadline(at,Math.max(0,c.remainingSeconds-snap.minutes*12),snap.calendar),dueAt:serviceDeadline(at,Math.max(0,c.remainingSeconds),snap.calendar)}});
    }
  }
}
export async function wakeClocks(){
  const now=new Date();
  const candidates=await prisma.portalSlaCycle.findMany({where:{endedAt:null,state:'RUNNING',nextWakeAt:{lte:now},request:{activity:{deletedAt:null,archivedAt:null},requestType:{portal:{desiredEnabled:true,archivedAt:null}}}},orderBy:{nextWakeAt:'asc'},take:50,
    include:{request:{include:{activity:{select:{workspaceId:true,assigneeId:true}},requestType:{select:{portalId:true}}}}}});
  for(const c of candidates){
    if(!c.dueAt || !c.runningFrom)continue;
    const snap=c.snapshot as unknown as ClockSnapshot;
    const warn=serviceDeadline(c.runningFrom,Math.max(0,c.remainingSeconds-snap.minutes*12),snap.calendar);
    const kind=now>c.dueAt?'BREACH':now>=warn?'WARNING':null;if(!kind)continue;
    await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "PortalSlaCycle" WHERE id=${c.id} FOR UPDATE`;
      const current=await tx.portalSlaCycle.findUnique({where:{id:c.id}});
      if(!current || current.endedAt || current.state!=='RUNNING' || Number(current.dueAt)!==Number(c.dueAt))return;
      const assigned=c.request.activity.assigneeId;
      const primary=await deskNotificationRecipient(c.request.activity.workspaceId,assigned);
      const recipients=primary?[primary]:[];
      if(kind==='BREACH'){
        const owner=await tx.workspace.findUnique({where:{id:c.request.activity.workspaceId},select:{ownerUserId:true}});
        if(owner && await isEligibleDeskUser(owner.ownerUserId,c.request.activity.workspaceId,'VIEW_ACTIVITIES') && !recipients.includes(owner.ownerUserId))recipients.push(owner.ownerUserId);
      }
      for(const recipientId of recipients){const notice=await tx.portalSlaNotice.upsert({where:{cycleId_recipientId_kind:{cycleId:c.id,recipientId,kind}},create:{cycleId:c.id,recipientId,kind},update:{}});await enqueue(tx,c.requestRef,'SLA:'+notice.id,'AGENT',recipientId);}
      await tx.portalSlaCycle.update({where:{id:c.id},data:{nextWakeAt:kind==='BREACH'?null:new Date(Number(c.dueAt)+1),...(kind==='BREACH'&&!current.breachedAt?{breachedAt:c.dueAt}:{})}});
    });
  }
}
