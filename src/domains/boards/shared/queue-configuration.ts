import { validateBoardDataSourceInput, resolveBoardDataSourceActivityWhere, assertActivityTypeIdsInWorkspace } from './board-data-source.js';

export async function workspaceQueueSource(workspaceId:string,boardId:string,viewerUserId:string){
 const board=await prisma.board.findFirst({where:{id:boardId,workspaceId,archived:false,type:'QUEUE'},select:{configuration:true}});
 if(!board)throw invalid('Unknown queue');
 const config=await queueConfiguration(workspaceId,board.configuration,viewerUserId);
 if(config.portalId)throw invalid('Choose a workspace queue');
 const activity=await resolveBoardDataSourceActivityWhere({workspaceId,viewerUserId,configuration:board.configuration});
 return {activity,typeIds:config.requestTypeIds??[]};
}
import prisma from '../../../platform/persistence/prisma.js';
import { BoardDataSourceError } from './board-data-source.js';

const invalid = (message:string) => new BoardDataSourceError(message,'VALIDATION');
let authorize: (workspaceId:string,portalId:string,actor:{userId:string})=>Promise<void>;
export function bindQueueAccess(check:typeof authorize) { authorize=check; }
export async function queueConfiguration(workspaceId:string,raw:unknown,userId:string) {
  const config = (raw ?? {}) as Record<string,unknown>;
  const { portalId, filter='All', sort='Newest', columns=['Organisation','Status','SLAs'] } = config;
  const allowedColumns=['Key','Summary','Request type','Requester','Organisation','Assignee','Status','SLAs','Updated'];

  if (typeof filter!=='string' || !['All','Open','Waiting for customer','Mine','Unassigned','At risk','Breached'].includes(filter) ||
      typeof sort!=='string' || !['Newest','Oldest'].includes(sort) || !Array.isArray(columns) ||
      columns.some(c=>!allowedColumns.includes(c)) || new Set(columns).size!==columns.length)
    throw invalid('Choose valid queue filters, sort and columns');
  const requestTypeIds=config.requestTypeIds??[];
  if(!Array.isArray(requestTypeIds)||requestTypeIds.some(id=>typeof id!=='string')||requestTypeIds.length>200)throw invalid('Invalid request type selection');
  const dataSource=validateBoardDataSourceInput(config.dataSource??{mode:'ALL'});
  if(dataSource.mode==='TYPES')await assertActivityTypeIdsInWorkspace(workspaceId,dataSource.activityTypeIds);
  if(!portalId){
    if(!await prisma.workspace.count({where:{id:workspaceId,type:'SERVICE_DESK',lifecycleStatus:'ACTIVE'}}))throw invalid('Queues require a Service Management workspace');
    if(requestTypeIds.length&&await prisma.portalRequestType.count({where:{id:{in:requestTypeIds},portal:{workspaceId,archivedAt:null},enabled:true}})!==requestTypeIds.length)throw invalid('Choose active request types in this workspace');
    return {filter,sort,columns:columns as string[],requestTypeIds:requestTypeIds as string[],dataSource};
  }
  if(typeof portalId!=='string')throw invalid('Invalid portal');
  if (!await prisma.workspacePortal.count({where:{id:portalId,workspaceId,type:'SERVICE_DESK',archivedAt:null,workspace:{type:'SERVICE_DESK'}}}))
    throw invalid('Choose a service portal in this Service Management workspace');
  try { await authorize(workspaceId,portalId,{userId}); }
  catch(e){if((e as {status?:number}).status===403)throw new BoardDataSourceError('Service agent access required','FILTER_FORBIDDEN',403);throw e;}
  return {portalId,filter,sort,columns:columns as string[]};
}
