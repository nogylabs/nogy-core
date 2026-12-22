import {resolveRequest} from '../core/support.js';
import {registerAccount,recoverAccount,activateAccount,resetAccount} from '../../identity/http/auth-registration.routes.js';
import {passwordSession,portalOrigin} from '../core/identity.js';
import {createReturn,consumeReturn} from '../core/return-state.js';
import {logo,publicPortalBrand} from '../core/portal-brand.js';
import {publicHelpLogo} from '../core/help-centre-discovery.js';
import { avatar, replaceAvatar } from '../core/customer-avatar.js';
import { addCustomerAttachment, listCustomerAttachments, readCustomerAttachment } from '../core/customer-attachments.js';
import sharp from 'sharp';
import * as desk from '../core/support.js';
import { Router, type RequestHandler, type Request, type Response } from 'express';
import { portalCookie, exchange, requireOrigin, session, startSignIn, throttle, type HostPortal } from '../core/identity.js';
import prisma from '../../../platform/persistence/prisma.js';
import {helpCentreAvailability} from '../core/help-centre-resolution.js';
import { liveArticles, publicPlainText, readAsset } from '../core/documentation-reader.js';
import { RegistryError } from '../core/validation.js';

export const publicApi=Router();
export const action=(fn:(req:Request,res:Response,p:HostPortal)=>Promise<unknown>):RequestHandler=>(req,res,next)=>{
  fn(req,res,res.locals.portal).catch(next);
};
publicApi.post('/session/password',action(passwordSession));
for(const [path,handler] of Object.entries({register:registerAccount,'forgot-password':recoverAccount,activate:activateAccount,'reset-password':resetAccount})){
  publicApi.post('/session/'+path,action(async(req,res,p)=>{
    requireOrigin(req,p);
    if(p.type!=='SERVICE_DESK')throw new RegistryError(404,'Unavailable');
    throttle(path+'/'+p.id+'/'+req.socket.remoteAddress,50);
    if(!req.body || Object.values(req.body).some(value=>typeof value!=='string'))throw new RegistryError(400,'Invalid details');
    return handler(req,res,portalOrigin(p));
  }));
}
async function registrationEnabled(){
  const s=await prisma.instanceSettings.findUnique({where:{id:'INSTANCE'},select:{customerSelfRegistrationEnabled:true,smtpEnabled:true}});
  return Boolean(s?.smtpEnabled&&s.customerSelfRegistrationEnabled);
}
publicApi.get('/info',action(async (req,res,p)=>{
  if((p.helpPrefix !== undefined && p.type === 'SERVICE_DESK')){
    try{await session(req,p);}catch{throw new RegistryError(404,'This page is unavailable.');}
  }
  const supportEnabled=(p.helpPrefix !== undefined && p.type === 'DOCUMENTATION') && (await helpCentreAvailability())?.settings.supportEnabled;
  if(p.type==='DOCUMENTATION' && p.mode!=='PUBLIC'){
    try{await session(req,p)}catch{
      return res.json({canRegister:false,name:'Documentation',type:p.type,mode:p.mode,branding:{},supportEnabled});
    }
  }
  res.json({supportEnabled,canRegister:p.type==='SERVICE_DESK'&&await registrationEnabled(),name:p.name,type:p.type,mode:p.mode,branding:await publicPortalBrand(p.type,p.branding)});
}));
publicApi.get('/logo',action(async(_req,res,p)=>{
  res.set('Cache-Control','no-store').type('image/png');
  try{res.send(await publicHelpLogo());}
  catch{res.send(await logo(p.id));}
}));
publicApi.post('/session/return-state',action(async(req,res,p)=>{
  requireOrigin(req,p);
  throttle('return/'+p.id+'/'+req.socket.remoteAddress,80);
  res.json({state:await createReturn(p,req.body?.email,req.body?.destination)});
}));
publicApi.post('/session/return-state/consume',action(async(req,res,p)=>{
  const customer=await session(req,p,true);
  res.json({path:await consumeReturn(p,customer,req.body?.state)});
}));
publicApi.post('/session/start',action(async(req,res,p)=>{
  requireOrigin(req,p);
  throttle('start/'+p.id+'/'+(req.socket.remoteAddress || ''),50);
  await startSignIn(p,req.body?.email,req.body?.state);
  res.sendStatus(202);
}));
publicApi.post('/session/exchange',action(async(req,res,p)=>{
  throttle('exchange/'+p.id+'/'+(req.socket.remoteAddress || ''),60);
  await exchange(req,res,p);res.sendStatus(204);
}));
publicApi.get('/session', action(async(req,res,p)=>{
  const s=await session(req,p);res.json({email:s.email,csrf:s.csrf,chartView:s.chartView,hasAvatar:p.type==='SERVICE_DESK' && !!(await prisma.storedFileLink.count({where:{ownerType:'PORTAL_CONTACT',ownerId:s.contactId,kind:'AVATAR'}})),emailNotifications:s.emailNotifications});
}));
publicApi.patch('/session/preferences',action(async(req,res,p)=>{
  if (p.type !== 'SERVICE_DESK') throw new RegistryError(404,'Unavailable');
  const s=await session(req,p,true);
  if (req.body?.chartView !== undefined) {
    if (p.type!=='SERVICE_DESK' || !['COUNTS','BARS'].includes(req.body.chartView)) throw new RegistryError(422,'Choose a chart style');
    await prisma.portalGrant.update({where:{id:s.grantId},data:{chartView:req.body.chartView}});return res.sendStatus(204);
  }
  if(typeof req.body?.emailNotifications!=='boolean')throw new RegistryError(422,'Choose an email preference');
  await prisma.portalGrant.update({where:{id:s.grantId},data:{emailNotifications:req.body.emailNotifications}});
  res.sendStatus(204);
}));
publicApi.get('/session/avatar',action(async(req,res,p)=>{
  if(p.type!=='SERVICE_DESK')throw new RegistryError(404,'Profile unavailable');
  const s=await session(req,p);res.set('Cache-Control','private, no-store').type('image/png').send(await avatar(s.contactId));
}));
for (const method of ['put','delete'] as const) publicApi[method]('/session/avatar',action(async(req,res,p)=>{
  if(p.type!=='SERVICE_DESK')throw new RegistryError(404,'Profile unavailable');
  const s=await session(req,p,true);await replaceAvatar(s.contactId,req.body?.image,method==='delete');res.sendStatus(204);
}));
publicApi.get('/requests',action(async(req,res,p)=>{
  if(p.type!=='SERVICE_DESK') throw new RegistryError(404,'Unavailable');
  res.set('Cache-Control','private, no-store').json(await desk.customerRequests(p,await session(req,p),req.query));
}));
publicApi.get('/requests/:ref',action(async(req,res,p)=>{
  const customer=await session(req,p);
  res.json(await resolveRequest(p,customer,req.params.ref));
}));
publicApi.delete('/session',action(async(req,res,p)=>{
  if (p.helpPrefix !== undefined) {
    const { endHelpSession } = await import('../core/help-centre-session.js');
    await endHelpSession(req, res);
    return;
  }
  const s=await session(req,p,true);
  await prisma.portalSession.deleteMany({where:{hash:s.hash}});
  const {name,options}=portalCookie(p);
  res.clearCookie(name,options).sendStatus(204);
}));
async function allowDocs(req:Request,p:HostPortal) {
  if(p.type!=='DOCUMENTATION')throw new RegistryError(404,'Article unavailable');
  if(p.mode!=='PUBLIC'){
    try{await session(req,p);}catch{throw new RegistryError(404,'Article unavailable');}
  }
}
publicApi.get('/docs/tree',action(async(req,res,p)=>{
  await allowDocs(req,p);
  const rows=await liveArticles(prisma,p.workspaceId,p.id);
  res.json({articles:rows.map(({id,slug,title,parentId})=>({id,slug,title,parentId}))});
}));
publicApi.get('/docs/search',action(async(req,res,p)=>{
  await allowDocs(req,p);
  const q=String(req.query.q || '').trim().slice(0,160).toLowerCase();
  const matches=q?(await liveArticles(prisma,p.workspaceId,p.id)).filter(x=>(x.title+' '+publicPlainText(x.safeText)).toLowerCase().includes(q)):[];
  const cursor=req.query.cursor;
  const start=cursor?matches.findIndex(x=>x.id===cursor)+1:0;
  if(cursor && !start)throw new RegistryError(400,'Invalid cursor');
  const page=matches.slice(start,start+20);
  res.json({articles:page.map(({id,slug,title})=>({id,slug,title})),next:start+20<matches.length?page[page.length-1].id:null});
}));
publicApi.get('/docs/:slug',action(async(req,res,p)=>{
  await allowDocs(req,p);
  const article=(await liveArticles(prisma,p.workspaceId,p.id)).find(x=>x.paths.includes(req.params.slug));
  if(!article)throw new RegistryError(404,'Article unavailable');
  const files=article.files.map(({id,name,image})=>({id,name,image}));
  res.json({slug:article.slug,title:article.title,body:article.safeText,updatedAt:article.updatedAt,files});
}));
publicApi.get('/assets/:key/preview',action(async(req,res,p)=>{
  await allowDocs(req,p);
  const asset=await readAsset(p.workspaceId,p.id,req.params.key);
  const raster=sharp(asset.bytes,{limitInputPixels:16000000,pages:1});
  const metadata=await raster.metadata();
  if(!['png','jpeg','webp','gif'].includes(metadata.format || ''))throw new RegistryError(404,'Preview unavailable');
  const bytes=await raster.resize({width:1400,height:1400,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  res.type('image/png').send(bytes);
}));
publicApi.get('/assets/:key',action(async(req,res,p)=>{
  await allowDocs(req,p);
  const asset=await readAsset(p.workspaceId,p.id,req.params.key);
  res.attachment(asset.name).type('application/octet-stream').send(asset.bytes);
}));
publicApi.get('/orgs',action(async(req,res,p)=>res.json(await desk.organizations(p,await session(req,p),req.query))));
publicApi.get('/orgs/:oid',action(async(req,res,p)=>res.json(await desk.customerDesk(p,await session(req,p),req.params.oid,req.query))));
publicApi.get('/orgs/:oid/logo',action(async(req,res,p)=>res.type('image/png').send(await desk.organizationLogo(p,await session(req,p),req.params.oid))));
publicApi.get('/orgs/:oid/help/:slug',action(async(req,res,p)=>res.json(await desk.helpArticle(p,await session(req,p),req.params.oid,req.params.slug))));
publicApi.get('/orgs/:oid/requests/:ref',action(async(req,res,p)=>res.json(await desk.detail(p,await session(req,p),req.params.oid,req.params.ref))));
publicApi.get('/orgs/:oid/requests/:ref/messages',action(async(req,res,p)=>res.json(await desk.customerMessages(p,await session(req,p),req.params.oid,req.params.ref,req.query))));
publicApi.get('/orgs/:oid/requests/:ref/attachments',action(async(req,res,p)=>res.json(await listCustomerAttachments(p,await session(req,p),req.params.oid,req.params.ref))));
publicApi.post('/orgs/:oid/requests/:ref/attachments',action(async(req,res,p)=>{
  res.status(201).json(await addCustomerAttachment(p,await session(req,p,true),req.params.oid,req.params.ref,req.body || {}));
}));
publicApi.get('/orgs/:oid/requests/:ref/attachments/:id',action(async(req,res,p)=>{
  const file=await readCustomerAttachment(p,await session(req,p),req.params.oid,req.params.ref,req.params.id);
  res.attachment(file.file.originalFileName).type(file.file.mimeType || 'application/octet-stream').send(file.bytes);
}));
publicApi.post('/orgs/:oid/requests',action(async(req,res,p)=>{
  const r=await desk.createRequest(p,await session(req,p,true),req.params.oid,req.get('Idempotency-Key'),req.body || {});
  const href=(p.helpPrefix !== undefined && p.type === 'SERVICE_DESK') ? p.basePath+'/requests/'+r.ref : (p.basePath||'')+'/o/'+req.params.oid+'/requests/'+r.ref;
  res.status(r.replay?200:201).json({ref:r.ref,href});
}));
publicApi.post('/orgs/:oid/requests/:ref/transitions',action(async(req,res,p)=>{
  await desk.customerTransition(p,await session(req,p,true),req.params.oid,req.params.ref,req.body?.edgeId);
  res.sendStatus(204);
}));
publicApi.post('/orgs/:oid/requests/:ref/messages',action(async(req,res,p)=>{
  await desk.reply(p,await session(req,p,true),req.params.oid,req.params.ref,req.get('Idempotency-Key'),req.body?.body);res.sendStatus(204);
}));
publicApi.use((err:unknown,_req:Request,res:Response,_next:import('express').NextFunction)=>{
  if(err instanceof RegistryError)res.status(err.status).json({error:err.message});
  else if(err instanceof Error && err.name==='FormSubmitError' && 'status' in err && typeof err.status==='number' && err.status<500)res.status(err.status).json({error:'The form changed or an answer is invalid. Refresh and review your answers.'});
  else res.status(503).json({error:'Portal unavailable'});
});
