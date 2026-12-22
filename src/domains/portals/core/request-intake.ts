import type { Prisma } from '@prisma/client';
import { invalid, RegistryError } from './validation.js';
import { isEligibleDeskUser } from './desk-staff.js';
import type { configuredFields } from './request-types.js';

type Adapter = {
  asCustomField: typeof import('../../forms/services/form-submit.service.js').asCustomField;
  createActivityRecord: typeof import('../../activities/services/activity-create.service.js').createActivityRecord;
  getHighestRank: typeof import('../../activities/lib/rank.js').getHighestRank;
  isDoneStatus: typeof import('../../activities/services/activity-events.service.js').isDoneStatus;
  resolveInitialActivityStatusForWorkspaceType: typeof import('../../activities/services/resolve-initial-activity-status.service.js').resolveInitialActivityStatusForWorkspaceType;
};
let adapter:Adapter;
export function bindIntake(value:Adapter){adapter=value;}

export async function intake(tx:Prisma.TransactionClient,workspaceId:string,contactId:string,
  config:{creatorId:string|null;defaultAgentId:string|null;activityTypeId:string|null;resolved:ReturnType<typeof configuredFields>},
  values:Record<string,unknown>,summary:string){
  const {creatorId,activityTypeId}=config;
  if(!creatorId||!activityTypeId||!await isEligibleDeskUser(creatorId,workspaceId,'CREATE_ACTIVITIES'))
    throw new RegistryError(409,'This request type needs review');
  let description='';
  let dueDate:Date|null=null,startDate:Date|null=null;
  const customFields=[];
  for(const f of config.resolved){
    const value=values[f.fieldId];
    const missing=value==null||(typeof value==='string'&&!value.trim())||(Array.isArray(value)&&!value.length);
    if(missing&&f.required) invalid(f.label+' is required');
    if(missing||f.key==='SUMMARY') continue;
    if(f.key==='DESCRIPTION'){description=String(value);continue;}
    if(f.type==='NUMBER'&&!Number.isFinite(Number(value))) invalid('Invalid number');
    if(f.type==='DATE'&&(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)) invalid('Invalid date');
    if(f.type==='DATE'&&f.key==='DUE_DATE'){dueDate=new Date(String(value));continue;}
    if(f.type==='DATE'&&f.key==='START_DATE'){startDate=new Date(String(value));continue;}
    try {customFields.push(adapter.asCustomField(f.type,f.fieldId,value,new Set(f.optionIds)));}
    catch {invalid('Invalid answer for '+f.label);}
  }
  const {slug}=await tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{slug:true}});
  const {linkedUserId}=await tx.portalContact.findUniqueOrThrow({where:{id:contactId},select:{linkedUserId:true}});
  const reporterId=linkedUserId&&await isEligibleDeskUser(linkedUserId,workspaceId,'CREATE_ACTIVITIES')?linkedUserId:creatorId;
  const assigneeId=config.defaultAgentId&&await isEligibleDeskUser(config.defaultAgentId,workspaceId,'ASSIGNABLE_USER')?config.defaultAgentId:null;
  const status=await adapter.resolveInitialActivityStatusForWorkspaceType({workspaceId,activityTypeId})??
    await tx.activityStatus.findUniqueOrThrow({where:{key:'TODO'}});
  const top=await tx.activity.findFirst({where:{workspaceId,rank:{not:null}},orderBy:{rank:'desc'},select:{rank:true}});
  return adapter.createActivityRecord(tx,{workspaceId,workspaceSlug:slug,activityTypeId,summary,description,creatorId,reporterId,
    assigneeId,parentId:null,rank:adapter.getHighestRank(top?.rank?[top.rank]:[]),startDate,dueDate,
    completedAt:adapter.isDoneStatus(status)?new Date():null,currentStatusId:status.id,statusSnapshot:status,actorUserId:creatorId,customFields});
}
