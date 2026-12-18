import {createHash,randomBytes} from 'node:crypto';
import prisma from '../../../platform/persistence/prisma.js';
import type {HostPortal,session} from './identity.js';
import {liveArticles} from './publication.js';
import {customerDesk,detail} from './support.js';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const article=/^\/docs\/([a-z0-9-]+)$/;
const support=/^\/o\/([a-zA-Z0-9_-]+)(?:\/(requests|help|new)\/([a-zA-Z0-9_-]+))?$/;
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
