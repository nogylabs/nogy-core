import { createHash, createCipheriv, createDecipheriv, randomBytes, createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Request, Response } from 'express';
import nodemailer from 'nodemailer';
import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError, invalid } from './validation.js';
import { change, type Actor } from './registry.js';
import { resolveDeliveryAddress } from './path-resolution.js';
import { resolveHelpDelivery } from './help-centre-resolution.js';
import type { resolvePortalHost } from './host-resolution.js';

export type HostPortal = NonNullable<Awaited<ReturnType<typeof resolvePortalHost>>> & { basePath?: string };
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const random = () => randomBytes(32).toString('base64url');
export function portalCookie(p:HostPortal) {
  if (p.basePath?.startsWith('/help')) {
    return {name:'__Secure-nogy-help', options:{secure:true,httpOnly:true,path:'/help',sameSite:'lax' as const}};
  }
  return {name:p.basePath ? '__Secure-nogy-path' : '__Host-nogy-portal',
    options:{secure:true,httpOnly:true,path:p.basePath || '/',sameSite:'lax' as const}};
}
export function sealPortalMail(s: string) { return seal(s); }
export function openPortalMail(s: string) { return open(s); }
const minute = 60000;
const activeContact = { disabledAt: null, OR: [{linkedUserId:null},{linkedUser:{isAccountEnabled:true,emailVerified:true,lifecycleStatus:'ACTIVE' as const}}] };
function key() {
  const path = process.env.PORTAL_MAIL_KEY_FILE;
  if (!path) throw new RegistryError(503, 'Portal mail is unavailable');
  mkdirSync(dirname(path), { recursive:true, mode:0o700 });
  try { writeFileSync(path, randomBytes(32), { flag:'wx', mode:0o600 }); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
  const bytes = readFileSync(path);
  if (bytes.length !== 32) throw new Error('Invalid portal mail key');
  return bytes;
}
function seal(s: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  const value = Buffer.concat([cipher.update(s,'utf8'), cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),value]).toString('base64');
}
function open(s: string) {
  const bytes = Buffer.from(s,'base64'), cipher = createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
  cipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
}
export function portalOrigin(p: HostPortal) {
  if (p.basePath) return p.primaryHost;
  return p.preview ? 'http://' + p.primaryHost + ':' + Number(process.env.NOGY_LOCAL_GATEWAY_PORT || 8080) : 'https://' + p.primaryHost;
}
const emailOf = (input: unknown) => typeof input === 'string' && input.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.trim()) ? input.trim().toLowerCase() : '';
export function invite(wid:string,pid:string,actor:Actor,match:string|undefined,address:unknown,revoke=false) {
  const email=emailOf(address);
  if (!email) invalid('Enter a valid email address');
  return change(wid,pid,actor,match,revoke?'PORTAL_ACCESS_REVOKED':'PORTAL_ACCESS_INVITED',async(tx,p)=>{
    const kind=p.type==='DOCUMENTATION'?'READER':'CUSTOMER';
    if (revoke) {
      const grant=await tx.portalGrant.findFirst({where:{portalId:pid,kind,contact:{email}}});
      if (!grant) throw new RegistryError(404,'Invitation not found');
      await tx.portalGrant.update({where:{id:grant.id},data:{revokedAt:new Date(),version:{increment:1}}});
      await tx.portalChallenge.deleteMany({where:{grantId:grant.id}});
      await tx.portalSession.deleteMany({where:{grantId:grant.id}});
    } else {
      const employee=await tx.user.findFirst({where:{email:{equals:email,mode:'insensitive'},emailVerified:true,isAccountEnabled:true,lifecycleStatus:'ACTIVE'},select:{id:true}});
      const link=employee?{linkedUserId:employee.id}:{};
      const contact=await tx.portalContact.upsert({where:{email},create:{email,...link},update:{}});
      if(employee&&!contact.linkedUserId)await tx.portalContact.updateMany({where:{id:contact.id,linkedUserId:null},data:link});
      await tx.portalAccessRequest.updateMany({where:{portalId:pid,contactId:contact.id,status:'PENDING'},
        data:{status:'APPROVED',decidedAt:new Date(),decidedBy:actor.userId}});
      const existing=await tx.portalGrant.findUnique({where:{portalId_contactId_kind:{portalId:pid,contactId:contact.id,kind}}});
      if (!existing) await tx.portalGrant.create({data:{portalId:pid,contactId:contact.id,kind}});
      else if (existing.revokedAt) await tx.portalGrant.update({where:{id:existing.id},data:{revokedAt:null,version:{increment:1}}});
    }
    return {};
  });
}
const buckets = new Map<string,{at:number,n:number}>();
export function throttle(value:string, limit:number) {
  const now=Date.now(), id=digest(value);
  if (buckets.size>=8192) for(const [k,b] of buckets) if(b.at<=now)buckets.delete(k);
  let b=buckets.get(id);
  if(!b || b.at<=now) {
    if(!b && buckets.size>=8192) throw new RegistryError(429,'Try again later');
    b={at:now+10*minute,n:0};buckets.set(id,b);
  }
  if(++b.n>limit) throw new RegistryError(429,'Try again later');
}
export async function startSignIn(p:HostPortal,emailInput:unknown,state?:unknown) {
  if (p.basePath?.startsWith('/help')) {
    const { startHelpSignIn } = await import('./help-centre-session.js');
    await startHelpSignIn(emailInput);
    return;
  }
  if (!process.env.PORTAL_MAIL_HOST || !process.env.PORTAL_MAIL_KEY_FILE) throw new RegistryError(503, 'Portal mail is unavailable');
  key();
  const email=emailOf(emailInput);
  if(!email) return;
  throttle('email/'+p.id+'/'+email,5);
  const grant=await prisma.portalGrant.findFirst({where:{portalId:p.id,revokedAt:null,contact:{...activeContact,email}}});
  if(!grant)return;
  const token=random(), now=new Date(), data={hash:digest(token),grantVersion:grant.version,host:p.primaryHost,expiresAt:new Date(+now+10*minute),
    usedAt:null,mailCipher:seal(portalOrigin(p)+'/sign-in#'+token+(typeof state==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(state)?'.'+state:'')),attempts:0,sendAfter:now};
  await prisma.portalChallenge.upsert({where:{grantId:grant.id},create:{grantId:grant.id,...data},update:data});
}
export async function deliverSignIns() {
  const { deliverHelpSignIns } = await import('./help-centre-session.js');
  await deliverHelpSignIns();
  if (!process.env.PORTAL_MAIL_HOST || !process.env.PORTAL_MAIL_KEY_FILE) return;
  const now=new Date();
  const rows=await prisma.portalChallenge.findMany({where:{usedAt:null,expiresAt:{gt:now},mailCipher:{not:null},sendAfter:{lte:now},grant:{revokedAt:null,contact:activeContact,portal:{archivedAt:null,desiredEnabled:true}}},
    include:{grant:{include:{contact:true}}},orderBy:{sendAfter:'asc'},take:5});
  for(const row of rows) {
    if(!row.mailCipher || row.grantVersion!==row.grant.version)continue;
    const won=await prisma.portalChallenge.updateMany({where:{id:row.id,hash:row.hash,sendAfter:row.sendAfter,usedAt:null},data:{sendAfter:new Date(+now+minute),attempts:{increment:1}}});
    if(!won.count)continue;
    const portal=await resolveHelpDelivery(row.host) || await resolveDeliveryAddress(row.host);
    if(!portal || portal.id!==row.grant.portalId || portal.primaryHost!==row.host) continue;
    const mail=nodemailer.createTransport({host:process.env.PORTAL_MAIL_HOST,port:Number(process.env.PORTAL_MAIL_PORT || 1025),
      connectionTimeout:4000,socketTimeout:5000});
    await mail.sendMail({from:'NoGy Portal <portal@nogy.local>',to:row.grant.contact.email,subject:'Your portal sign-in link',
      text:'Open this link in the browser where you want to sign in. It expires in ten minutes.\n\n'+open(row.mailCipher)});
    await prisma.portalChallenge.updateMany({where:{id:row.id,hash:row.hash},data:{mailCipher:null}});
  }
}
export function requireOrigin(req:Request,p:HostPortal) {
  if (p.basePath?.startsWith('/help')) {
    const origin = (process.env.PORTAL_PATH_ORIGIN || process.env.FRONTEND_URL || '');
    if (!origin || req.get('origin') !== new URL(origin).origin) throw new RegistryError(403,'Origin not allowed');
    return;
  }
  if(req.get('origin')!==new URL(portalOrigin(p)).origin) throw new RegistryError(403,'Origin not allowed');
}
const rawCookie = (req:Request,p:HostPortal) => {
  const {name:cookie}=portalCookie(p);
  return (req.headers.cookie || '').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1) || '';
};
const csrfFor=(raw:string)=>createHmac('sha256',raw).update('portal-csrf-v1').digest('base64url');
export async function exchange(req:Request,res:Response,p:HostPortal) {
  if (p.basePath?.startsWith('/help')) {
    const { exchangeHelpToken } = await import('./help-centre-session.js');
    await exchangeHelpToken(req, res);
    return;
  }
  requireOrigin(req,p);
  const token=req.body?.token;
  if(typeof token!=='string'||token.length!==43)throw new RegistryError(401,'Link unavailable or expired');
  const now=new Date(),raw=random();
  await prisma.$transaction(async tx=>{
    const c=await tx.portalChallenge.findFirst({where:{hash:digest(token),host:p.primaryHost,usedAt:null,expiresAt:{gt:now},grant:{portalId:p.id,revokedAt:null,contact:activeContact}},include:{grant:true}});
    if(!c||c.grantVersion!==c.grant.version)throw new RegistryError(401,'Link unavailable or expired');
    const used=await tx.portalChallenge.updateMany({where:{id:c.id,hash:c.hash,usedAt:null},data:{usedAt:now,mailCipher:null}});
    if(!used.count)throw new RegistryError(401,'Link unavailable or expired');
    await tx.portalContact.update({where:{id:c.grant.contactId},data:{verifiedAt:now}});
    await tx.portalSession.deleteMany({where:{hash:digest(rawCookie(req,p))}});
    await tx.portalSession.create({data:{hash:digest(raw),grantId:c.grantId,grantVersion:c.grantVersion,host:p.primaryHost,idleUntil:new Date(+now+30*minute),expiresAt:new Date(+now+480*minute)}});
  });
  const {name,options}=portalCookie(p);
  res.cookie(name,raw,{...options,maxAge:480*minute});
}
export async function session(req:Request,p:HostPortal,write=false) {
  if (p.basePath?.startsWith('/help')) {
    const { helpSessionForPortal } = await import('./help-centre-session.js');
    return helpSessionForPortal(req, p, write);
  }
  if(p.type==='DOCUMENTATION') throw new RegistryError(404,'Use the Help Centre to sign in');
  const raw=rawCookie(req,p),now=new Date();
  if(raw.length!==43)throw new RegistryError(401,'Sign in to continue');
  const s=await prisma.portalSession.findFirst({where:{hash:digest(raw),host:p.primaryHost,revokedAt:null,idleUntil:{gt:now},expiresAt:{gt:now},grant:{portalId:p.id,
    kind:'CUSTOMER',revokedAt:null,contact:{...activeContact,verifiedAt:{not:null}}}},include:{grant:{include:{contact:true}}}});
  if(!s||s.grantVersion!==s.grant.version)throw new RegistryError(401,'Sign in to continue');
  const csrf=csrfFor(raw);
  if(write){requireOrigin(req,p);if(req.get('X-Portal-CSRF')!==csrf)throw new RegistryError(403,'Refresh your session');}
  // Extend active sessions once per minute instead of serializing simultaneous reads on the same row.
  if (+s.idleUntil < +now + 29*minute && +s.idleUntil < +s.expiresAt) {
    await prisma.portalSession.updateMany({where:{hash:s.hash,revokedAt:null,idleUntil:s.idleUntil},
      data:{idleUntil:new Date(Math.min(+s.expiresAt,+now+30*minute))}});
  }
  return {contactId:s.grant.contactId,email:s.grant.contact.email,csrf,hash:s.hash,grantId:s.grantId,chartView:s.grant.chartView,emailNotifications:s.grant.emailNotifications};
}

// Credential checks are shared with the internal directory. Only a portal session is issued.
export async function passwordSession(req:Request,res:Response,p:HostPortal) {
  if (p.basePath?.startsWith('/help')) {
    const { passwordHelpSession } = await import('./help-centre-session.js');
    await passwordHelpSession(req, res);
    if (p.id !== 'help-centre' && p.type === 'SERVICE_DESK') {
      const customer = await session(req, p);
      if (!customer.grantId) throw new RegistryError(404, 'This page is unavailable.');
    }
    res.sendStatus(204);
    return;
  }
  requireOrigin(req,p);
  if(p.type!=='SERVICE_DESK')throw new RegistryError(404,'Sign-in unavailable');
  const email=emailOf(req.body?.email),password=req.body?.password;
  const deny=()=>new RegistryError(401,'Check your email and password and confirm that your account is active.');
  if(!email||typeof password!=='string'||!password||password.length>512)throw deny();
  throttle('password/'+p.id+'/'+req.socket.remoteAddress,100);
  throttle('password/'+email,12);
  const bcrypt=(await import('bcrypt')).default;
  const user=await prisma.user.findFirst({where:{email:{equals:email,mode:'insensitive'},
    directoryAccounts:{some:{isActive:true,directory:{type:'INTERNAL',isActive:true}}}},
    select:{id:true,password:true}});
  const valid=await bcrypt.compare(password,user?.password || '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy');
  if(!valid||!user?.password)throw deny();
  const raw=random(),now=new Date();
  const result=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "WorkspacePortal" WHERE id=${p.id} FOR UPDATE`;
    const portal=await tx.workspacePortal.findFirst({where:{id:p.id,type:'SERVICE_DESK',archivedAt:null,desiredEnabled:true}});
    const current=await tx.user.findFirst({where:{id:user.id,password:user.password,email:{equals:email,mode:'insensitive'},
      lifecycleStatus:'ACTIVE',emailVerified:true,isAccountEnabled:true},select:{globalRole:true}});
    if(!portal||!current)throw deny();
    let contact=await tx.portalContact.findUnique({where:{email}});
    if(contact?.disabledAt || (contact?.linkedUserId && contact.linkedUserId!==user.id))return 'DENIED';
    if(!contact && current.globalRole!=='CUSTOMER')return 'DENIED';
    contact=await tx.portalContact.upsert({where:{email},create:{email,verifiedAt:now,linkedUserId:user.id},update:{}});
    if(contact.disabledAt || (contact.linkedUserId&&contact.linkedUserId!==user.id))return 'DENIED';
    const key={portalId:p.id,contactId:contact.id};
    const where={...key,kind:'CUSTOMER'};
    let grant=await tx.portalGrant.findUnique({where:{portalId_contactId_kind:where}});
    if(grant?.revokedAt || (!grant && current.globalRole!=='CUSTOMER'))return 'DENIED';
    await tx.portalContact.update({where:{id:contact.id},data:{verifiedAt:now,linkedUserId:user.id}});
    if(!grant){
      const approval=await tx.portalAccessRequest.findUnique({where:{portalId_contactId:key}});
      if(approval?.status==='REJECTED')return 'DENIED';
      if(approval?.status==='PENDING'||portal.requireCustomerApproval){
        if(!approval)await tx.portalAccessRequest.create({data:key});
        return 'PENDING';
      }
      grant=await tx.portalGrant.create({data:where});
    }
    await tx.portalSession.deleteMany({where:{hash:digest(rawCookie(req,p))}});
    await tx.portalSession.create({data:{hash:digest(raw),host:p.primaryHost,grantId:grant.id,grantVersion:grant.version,
      idleUntil:new Date(+now+30*minute),expiresAt:new Date(+now+480*minute)}});
    return 'ACTIVE';
  });
  if(result!=='ACTIVE')throw new RegistryError(403,result==='PENDING'?'Your access request is waiting for manager approval.':'Access to this portal has not been granted. Contact support.');
  const {name,options}=portalCookie(p);
  res.cookie(name,raw,{...options,maxAge:480*minute});
  res.sendStatus(204);
}
