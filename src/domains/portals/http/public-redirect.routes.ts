import {Router} from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import {resolvePortalHost} from '../core/host-resolution.js';

export const publicRedirect=Router();
publicRedirect.get(/.*/,async(req,res)=>{
  res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer');
  const missing=()=>res.status(404).send('This portal is unavailable.');
  const match=/^\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/[a-zA-Z0-9_/-]*|)$/i.exec(req.path);
  if(!match||req.path.length>512)return void missing();
  try{
    const portal=await prisma.workspacePortal.findUnique({where:{publicKey:match[1].toLowerCase()},select:{id:true,domains:{where:{primary:true,detachedAt:null},select:{hostnameAscii:true}}}});
    const host=portal?.domains[0]?.hostnameAscii;
    const site=host?await resolvePortalHost(host,'serve'):null;
    if(!site||site.id!==portal?.id)return void missing();
    const suffix=match[2]||'/';
    if(suffix!=='/'&&!(site.type==='DOCUMENTATION'?/^\/docs\/[a-z0-9-]+$/:/^\/o\/[a-zA-Z0-9_-]+(?:\/(?:requests|help|new)\/[a-zA-Z0-9_-]+)?$/).test(suffix))return void missing();
    const origin=site.preview?'http://'+site.primaryHost+':'+Number(process.env.NOGY_LOCAL_GATEWAY_PORT||8080):'https://'+site.primaryHost;
    res.redirect(302,origin+suffix);
  }catch{missing()}
});
