import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import prisma from '../../../platform/persistence/prisma.js';
import { getStorageAdapter, createStorageKeyForDomain } from '../../../platform/storage/storage.service.js';
import { RegistryError, invalid } from './validation.js';

const owner = (contactId: string) => ({ ownerType:'PORTAL_CONTACT' as const, ownerId:contactId, kind:'AVATAR' as const });
const maxBytes = 5 * 1024 * 1024;
export async function avatar(contactId:string) {
  const link = await prisma.storedFileLink.findFirst({where:{...owner(contactId),file:{deletedAt:null}},include:{file:true}});
  if (!link) throw new RegistryError(404,'No profile picture');
  return getStorageAdapter().getObject(link.file.storageKey);
}
export async function replaceAvatar(contactId:string,input:unknown,remove=false) {
  let png:Buffer|undefined;
  if (!remove) {
    if (typeof input!=='string' || !input.length) invalid('Choose a PNG, JPEG, GIF or WebP up to 5 MB');
    const raw=Buffer.from(input,'base64');
    if (!raw.length || raw.length>maxBytes) invalid('Choose a PNG, JPEG, GIF or WebP up to 5 MB');
    try {
      const img=sharp(raw,{limitInputPixels:16_777_216,failOn:'warning'});
      const format=(await img.metadata()).format || '';
      if (!['png','jpeg','gif','webp'].includes(format)) invalid('Choose a PNG, JPEG, GIF or WebP');
      png=await img.rotate().resize(192,192,{fit:'cover'}).png().toBuffer();
    } catch { invalid('Choose a valid profile picture'); }
  }
  const id=randomUUID(),storageKey=createStorageKeyForDomain('PORTAL_AVATAR',id),storage=getStorageAdapter();
  if (png) await storage.putObject(storageKey,png,'image/png');
  let previous:string[];
  try {
    previous=await prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "PortalContact" WHERE id=${contactId} FOR UPDATE`;
      const old=await tx.storedFileLink.findMany({where:owner(contactId),include:{file:true}});
      if (png) await tx.storedFile.create({data:{id,storageKey,sizeBytes:png.length,mimeType:'image/png',originalFileName:'profile.png',
        links:{create:{...owner(contactId),isPrimary:true}}}});
      await tx.storedFileLink.deleteMany({where:{id:{in:old.map(l=>l.id)}}});
      await tx.storedFile.updateMany({where:{id:{in:old.map(l=>l.fileId)}},data:{deletedAt:new Date()}});
      return old.map(l=>l.file.storageKey);
    });
  } catch(e) { if (png) await storage.deleteObject(storageKey); throw e; }
  await Promise.all(previous.map(key=>storage.deleteObject(key)));
}
