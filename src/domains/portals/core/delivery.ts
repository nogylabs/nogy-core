import {selectedOrganisation} from './organisation-scope.js';
import nodemailer from 'nodemailer';
import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { deskNotificationRecipient, isEligibleDeskUser } from './desk-staff.js';
import { resolveAddress } from './path-resolution.js';
import { resolveHelpSpace } from './help-centre-resolution.js';
import { resolvePortalHost } from './host-resolution.js';
import { portalOrigin } from './identity.js';
import { activityDetailPath } from '../../../platform/routing/canonical-path.js';

export async function enqueue(tx:Prisma.TransactionClient,requestRef:string,event:string,recipientKind:string,recipientId:string){
  const key={requestRef,event,recipientKind,recipientId};
  await tx.portalDelivery.upsert({where:{requestRef_event_recipientKind_recipientId:key},create:key,update:{}});
}
async function authorizedMail(id:string){
  const job=await prisma.portalDelivery.findUniqueOrThrow({where:{id},include:{request:{include:{
    activity:{include:{workspace:{select:{visibility:true,lifecycleStatus:true,slug:true}}}},audience:{include:{organization:true}},requestType:{include:{portal:{include:{domains:{where:{primary:true,detachedAt:null}}}}}}
  }}}});
  const r=job.request, org=r.audience,portal=r.requestType.portal;
  if((org?(!org.enabled || org.organization.disabledAt || org.portalId!==portal.id):r.visibility!=='OWN') || r.activity.deletedAt || r.activity.archivedAt || r.activity.workspace.visibility!=='PRIVATE' ||
    r.activity.workspace.lifecycleStatus!=='ACTIVE' || r.activity.workspaceId!==portal.workspaceId)return;
  const primary=portal.domains[0];
  const help=portal.slug ? await resolveHelpSpace('SERVICE_DESK', portal.slug) : null;
  const resolved=help && !('redirect' in help) ? help : primary ? await resolvePortalHost(primary.hostnameAscii,'serve') :
    portal.publicKey && await resolveAddress(portal.publicKey);
  if(!resolved || resolved.id!==portal.id)return;
  const p=resolved as import('./identity.js').HostPortal;
  if(job.recipientKind==='CUSTOMER'){
    if(org && !await prisma.customerOrganization.count({where:{id:org.organizationId,...selectedOrganisation(p.workspaceId)}}))return;
    if(job.recipientId!==r.requesterContactId)return;
    const g=await prisma.portalGrant.findFirst({where:{contactId:r.requesterContactId,portalId:p.id,kind:'CUSTOMER',revokedAt:null,emailNotifications:true,
      contact:{verifiedAt:{not:null},disabledAt:null,OR:[{linkedUserId:null},{linkedUser:{isAccountEnabled:true,emailVerified:true,lifecycleStatus:'ACTIVE'}}],
        memberships:org?{some:{organizationId:org.organizationId,revokedAt:null}}:undefined}},select:{contact:{select:{email:true}}}});
    if(!g)return;
    const href=p.basePath?.startsWith('/help') ? portalOrigin(p)+'/requests/'+r.publicRef : portalOrigin(p)+'/o/'+(org?.id||'me')+'/requests/'+r.publicRef;
    return {to:g.contact.email,subject:'Update to your support request',text:'Open your request: '+href};
  }
  const user=await prisma.user.findFirst({where:{id:job.recipientId,isAccountEnabled:true,lifecycleStatus:'ACTIVE'}});
  if(!user?.email || !(await isEligibleDeskUser(user.id,p.workspaceId,'VIEW_ACTIVITIES')))return;
  if(job.event.startsWith('SLA:')){
    const notice=await prisma.portalSlaNotice.findUnique({where:{id:job.event.slice(4)},include:{cycle:true}});
    if(!notice || notice.recipientId!==user.id || notice.cycle.endedAt || notice.cycle.state!=='RUNNING' || (notice.kind==='WARNING' && (!notice.cycle.dueAt || notice.cycle.dueAt<new Date())))return;
  }
  const fallback=await deskNotificationRecipient(p.workspaceId,r.activity.assigneeId);
  const owner=await prisma.workspace.findUnique({where:{id:p.workspaceId},select:{ownerUserId:true}});
  if(user.id!==fallback && !(job.event.startsWith('SLA:') && owner?.ownerUserId===user.id && await isEligibleDeskUser(user.id,p.workspaceId,'VIEW_ACTIVITIES')))return;
  const ws=r.activity.workspace.slug || p.workspaceId;
  const href=(process.env.FRONTEND_URL || 'http://localhost:8080')+activityDetailPath(ws,r.activity.key);
  return {to:user.email,subject:job.event.startsWith('SLA:')?'Service level alert':'Customer reply',text:'Open the request: '+href};
}
export async function deliverUpdates(){
  if(!process.env.PORTAL_MAIL_HOST)return;
  const jobs=await prisma.portalDelivery.findMany({where:{state:'PENDING',dueAt:{lte:new Date()}},orderBy:{dueAt:'asc'},take:10});
  for(const job of jobs){
    const win=await prisma.portalDelivery.updateMany({where:{id:job.id,state:'PENDING',attempts:job.attempts},data:{state:'SENDING',attempts:{increment:1}}});
    if(!win.count)continue;
    try{
      const mail=await authorizedMail(job.id);
      if(!mail){await prisma.portalDelivery.update({where:{id:job.id},data:{state:'SUPPRESSED'}});continue;}
      const transport=nodemailer.createTransport({host:process.env.PORTAL_MAIL_HOST,port:Number(process.env.PORTAL_MAIL_PORT||1025),connectionTimeout:4000,socketTimeout:5000});
      const sent=await transport.sendMail({...mail,from:'NoGy Portal <portal@nogy.local>',messageId:'<'+job.id+'@portal.nogy.local>'});
      await prisma.portalDelivery.update({where:{id:job.id},data:{state:'SENT',providerId:sent.messageId}});
    }catch(reason){
      const err=reason as {code?:string;command?:string};
      const beforeDelivery=err.command==='CONN'||err.code==='ECONNREFUSED';
      const delay=[1,5,15,60][job.attempts];
      await prisma.portalDelivery.update({where:{id:job.id},data:{state:beforeDelivery&&delay?'PENDING':'PARKED',dueAt:new Date(Date.now()+(delay||60)*60000)}});
    }
  }
}
