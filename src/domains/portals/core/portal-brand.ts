import sharp from 'sharp';
import {createHash,randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {createStorageKeyForDomain,getStorageAdapter} from '../../../platform/storage/storage.service.js';
import {change,read,type Actor} from './registry.js';
import {invalid,RegistryError,revision} from './validation.js';

const scope=(ownerId:string)=>({ownerType:'PORTAL' as const,ownerId,kind:'LOGO' as const,isPrimary:true});
export async function publicBrand(raw:unknown){
  const settings=raw as Prisma.JsonObject;
  if(settings.accent && settings.accent!=='system')return settings;
  const system=await prisma.instanceSettings.findUnique({where:{id:'INSTANCE'},select:{appearancePreset:true,appearanceCustomPrimary:true}});
  return {...settings,accent:system?.appearancePreset.toLowerCase()||'light',colour:system?.appearanceCustomPrimary};
}
export async function publicPortalBrand(type:'DOCUMENTATION'|'SERVICE_DESK', raw:unknown){
  const {helpCentreAvailability}=await import('./help-centre-resolution.js');
  if(await helpCentreAvailability()){
    const {publicHelpSpaceBrand}=await import('./help-centre-discovery.js');
    return publicHelpSpaceBrand(type);
  }
  return publicBrand(raw);
}
export async function logo(id:string){
  const link=await prisma.storedFileLink.findFirst({where:{...scope(id),file:{deletedAt:null,mimeType:'image/png'}},include:{file:true}});
  if(!link)throw new RegistryError(404,'Logo unavailable');
  const bytes=await getStorageAdapter().getObject(link.file.storageKey);
  if(createHash('sha256').update(bytes).digest('hex')!==link.file.checksumSha256)throw new RegistryError(404,'Logo unavailable');
  return bytes;
}
export async function replaceLogo(wid:string,id:string,actor:Actor,match:string|undefined,image:unknown){
  revision(match,(await read(wid,id,actor)).revision);
  let png:Buffer|undefined;
  if(image!==null){
    if(typeof image!=='string'||!image||image.length>88000)invalid('Select a PNG or JPEG up to 64 KiB.');
    try {
      const source=sharp(Buffer.from(image,'base64'),{limitInputPixels:4194304,failOn:'warning'});
      if(!['jpeg','png'].includes((await source.metadata()).format||''))invalid('Unsupported image');
      png=await source.rotate().resize(480,160,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
    }catch{invalid('Choose a valid PNG or JPEG up to four megapixels.')}
  }
  const storage=getStorageAdapter(), fileId=randomUUID(),storageKey=createStorageKeyForDomain('PORTAL_LOGO',fileId);
  if(png)await storage.putObject(storageKey,png,'image/png');
  const previous:string[]=[];
  try{
    const result=await change(wid,id,actor,match,'PORTAL_LOGO_CHANGED',async(tx,portal)=>{
      const old=await tx.storedFileLink.findMany({where:scope(id),include:{file:true}});
      for(const link of old){
        await tx.storedFileLink.delete({where:{id:link.id}});
        if(!await tx.storedFileLink.count({where:{fileId:link.fileId}})){
          await tx.storedFile.update({where:{id:link.fileId},data:{deletedAt:new Date()}});
          previous.push(link.file.storageKey);
        }
      }
      if(png)await tx.storedFile.create({data:{id:fileId,storageKey,originalFileName:'logo.png',mimeType:'image/png',
        checksumSha256:createHash('sha256').update(png).digest('hex'),sizeBytes:png.length,uploadedByUserId:actor.userId,links:{create:scope(id)}}});
      return {branding:{...(portal.branding as Prisma.JsonObject),hasLogo:Boolean(png)}};
    });
    await Promise.allSettled(previous.map(key=>storage.deleteObject(key)));
    return result;
  }catch(error){if(png)await storage.deleteObject(storageKey);throw error;}
}
