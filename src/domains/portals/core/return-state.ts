import {createHash,randomBytes} from 'node:crypto';
import type {Request,Response} from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import type {HostPortal,session} from './identity.js';
import {liveArticles} from './documentation-reader.js';
import {customerDesk,detail} from './support.js';
import {entitledServiceDesk} from './customer-entitlements.js';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const article=/^\/docs\/([a-z0-9-]+)$/;
const support=/^\/o\/([a-zA-Z0-9_-]+)(?:\/(requests|help|new)\/([a-zA-Z0-9_-]+))?$/;
const helpDest=/^\/help(?:\/(?:account|docs(?:\/[a-z0-9-]+(?:\/articles\/[a-z0-9-]+)?)?|support(?:\/[a-z0-9-]+(?:\/(?:requests(?:\/[a-zA-Z0-9_-]+)?|new\/[a-z0-9-]+|o\/[a-zA-Z0-9_-]+(?:\/(?:requests(?:\/[a-zA-Z0-9_-]+)?|(?:help|new)\/[a-zA-Z0-9_-]+))?))?)?))?$/;
import { helpCentreCookie } from './help-centre-session.js';

function rawReturnCookie(req:Request){
  const returnCookie = { name: helpCentreCookie().name + '-return' };
  return (req.headers.cookie || '').split(';').map(v=>v.trim()).find(v=>v.startsWith(returnCookie.name+'='))?.slice(returnCookie.name.length+1) || '';
}
function bindReturn(res:Response){
  const raw=randomBytes(32).toString('base64url');
  const cookie = helpCentreCookie();
  res.cookie(cookie.name + '-return',raw,{...cookie.options,maxAge:15*60*1000});
  return hash(raw);
}
function cookieMatches(req:Request,browserHash:string){
  const raw=rawReturnCookie(req);
  return Boolean(browserHash && raw.length===43 && hash(raw)===browserHash);
}

export async function createReturn(p:HostPortal,email:unknown,destination:unknown){
  if(typeof email!=='string'||email.length>254||typeof destination!=='string'||destination.length>512||
     !(p.type==='DOCUMENTATION'?article:support).test(destination))return '';
  const state=randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.portalAuthReturnState.deleteMany({where:{expiresAt:{lte:new Date()}}}),
    prisma.portalAuthReturnState.create({data:{hash:hash(state),host:p.primaryHost,portalId:p.id,
      emailHash:hash(email.trim().toLowerCase()),destination,expiresAt:new Date(Date.now()+900000)}})
  ]);
  return state;
}
export async function consumeReturn(p:HostPortal,customer:Awaited<ReturnType<typeof session>>,state:unknown){
  const root=(p.basePath||'')+'/';
  if(typeof state!=='string'||state.length!==43)return root;
  const where={hash:hash(state),portalId:p.id,host:p.primaryHost,emailHash:hash(customer.email.trim().toLowerCase()),expiresAt:{gt:new Date()}};
  const row=await prisma.portalAuthReturnState.findFirst({where});
  if(!row||!(await prisma.portalAuthReturnState.deleteMany({where})).count)return root;
  const path=row.destination;
  if(p.type==='DOCUMENTATION'){
    const slug=article.exec(path)?.[1];
    return slug&&(await liveArticles(prisma,p.workspaceId,p.id)).some(r=>r.paths.includes(slug))?(p.basePath||'')+path:root;
  }
  if(!(await entitledServiceDesk(customer.contactId,p.id)))return root;
  const match=support.exec(path);
  if(!match)return root;
  const [,oid,section,key]=match;
  try{
    if(section==='requests')await detail(p,customer,oid,key);
    else{
      const desk=await customerDesk(p,customer,oid,{});
      if(section==='new'&&!desk.types.some(t=>t.slug===key))return root;
      if(section==='help'&&!desk.articles.some(a=>a.slug===key))return root;
    }
    return (p.basePath||'')+path;
  }catch{return root}
}
export async function createHelpReturn(req:Request,res:Response,email:unknown,destination:unknown){
  if(typeof email!=='string'||email.length>254||typeof destination!=='string'||destination.length>512||!helpDest.test(destination))return '';
  const { helpCentreHost } = await import('./help-centre-session.js');
  const host=helpCentreHost();
  if(!host)return '';
  const state=randomBytes(32).toString('base64url');
  const browserHash=bindReturn(res);
  await prisma.$transaction([
    prisma.helpCentreAuthReturnState.deleteMany({where:{expiresAt:{lte:new Date()}}}),
    prisma.helpCentreAuthReturnState.create({data:{hash:hash(state),host,emailHash:hash(email.trim().toLowerCase()),destination,browserHash,expiresAt:new Date(Date.now()+900000)}})
  ]);
  return state;
}
export async function consumeHelpReturn(req:Request,customer:{email:string;contactId:string},state:unknown){
  const { helpCentreHost } = await import('./help-centre-session.js');
  const host=helpCentreHost();
  if(!host||typeof state!=='string'||state.length!==43)return '/help/support';
  const where={hash:hash(state),host,emailHash:hash(customer.email.trim().toLowerCase()),expiresAt:{gt:new Date()}};
  const row=await prisma.helpCentreAuthReturnState.findFirst({where});
  if(!row||!cookieMatches(req,row.browserHash)||!(await prisma.helpCentreAuthReturnState.deleteMany({where})).count)return '/help/support';
  if(!helpDest.test(row.destination))return '/help/support';
  const docs=/^\/help\/docs\/([a-z0-9-]+)(?:\/articles\/([a-z0-9-]+))?$/.exec(row.destination);
  if(docs){
    const portal=await prisma.workspacePortal.findFirst({where:{OR:[{slug:docs[1],type:'DOCUMENTATION'},{type:'SERVICE_DESK',slugReservations:{some:{directory:'DOCUMENTATION',normalizedSlug:docs[1],expiresAt:null}}}],archivedAt:null,desiredEnabled:true,workspace:{lifecycleStatus:'ACTIVE'}}});
    if(!portal || (portal.portalAccess!=='PUBLIC' && !await entitledServiceDesk(customer.contactId,portal.id,'DOCUMENTATION')))return '/help/docs';
    if(docs[2] && !(await liveArticles(prisma,portal.workspaceId,portal.id)).some(article=>article.paths.includes(docs[2])))return '/help/docs';
  }
  const slug=/^\/help\/support\/([a-z0-9-]+)/.exec(row.destination)?.[1];
  if(slug){
    const portal=await prisma.workspacePortal.findFirst({where:{slug,type:'SERVICE_DESK',archivedAt:null},select:{id:true}});
    if(!portal||!(await entitledServiceDesk(customer.contactId,portal.id)))return '/help/support';
  }
  return row.destination;
}
