import {selection} from './release-selection.js';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { getStorageAdapter } from '../../../platform/storage/storage.service.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { change, read, type Actor } from './registry.js';
import { invalid, RegistryError, text } from './validation.js';

type Tx = Prisma.TransactionClient;
const articleLink = /(?<!!)\[([^\]\n]+)\]\(\/docs\/([a-z0-9-]+)\)/g;
const unavailable = () => new RegistryError(404, 'Article unavailable');
const sourceScope = (wid: string) => ({ archivedAt: null, wikiSpace: { workspaceId: wid, deletedAt: null } });
const assetScope = (pageId: string) => ({ ownerId: pageId, ownerType: 'WIKI_PAGE' as const, kind: 'WIKI_ATTACHMENT' as const,
  file: { deletedAt: null, checksumSha256: { not: null }, sizeBytes: { lte: 8 * 1024 * 1024 } } });
const attachments = { id:true, name:true, checksum:true, link:{include:{file:true}} } as const;

async function requirePublisher(wid: string, actor: Actor) {
  if (!await can(actor.userId, undefined, wid, 'MANAGE_WIKI')) throw new RegistryError(403, 'Manage wiki permission required');
}

export async function candidates(wid:string,pid:string,actor:Actor,query:Record<string,unknown>){
  await read(wid,pid,actor);
  await requirePublisher(wid,actor);
  const pageId=typeof query.pageId==='string'?query.pageId:'';
  const tree=query.tree==='1',parent=typeof query.parent==='string'?query.parent:null;
  const search=typeof query.q==='string'?query.q.trim().slice(0,160):'';
  const offset=Math.max(0,parseInt(String(query.offset),10)||0);
  const limit=pageId?1:tree?30:250;
  const where=sourceScope(wid);
  const select={id:true,title:true,versionNumber:true,parentPageId:true,sortOrder:true,
    _count:{select:{children:{where}}},
    portalPublications:{where:{portalId:pid},select:{id:true,slug:true,currentGeneration:true,
      releases:{orderBy:{generation:'desc' as const},select:{generation:true,title:true,versionNumber:true,rollbackGeneration:true}}}}};
  const result=await prisma.wikiPage.findMany({where:{...where,...(pageId?{id:pageId}:search?
    {OR:[{title:{contains:search,mode:'insensitive'}},{searchExcerptPlain:{contains:search,mode:'insensitive'}}]}:
    tree?{parentPageId:parent}:{})},orderBy:[{sortOrder:'asc'},{title:'asc'},{id:'asc'}],skip:offset,take:limit+1,select});
  const pages=result.slice(0,limit);
  const seen=new Set(pages.map(p=>p.id));
  const matched=pages.map(p=>p.id);
  if(tree && search){
    let frontier=pages;
    while(frontier.length){
      const ids=[...new Set(frontier.flatMap(p=>p.parentPageId&&!seen.has(p.parentPageId)?[p.parentPageId]:[]))];
      if(!ids.length)break;
      frontier=await prisma.wikiPage.findMany({where:{...where,id:{in:ids}},select});
      for(const p of frontier){seen.add(p.id);pages.push(p)}
    }
  }
  return {pages,matched,next:result.length>limit?offset+limit:null};
}

export async function previewRelease(wid:string,pid:string,actor:Actor,pageId:string,branch=false) {
  await read(wid,pid,actor);
  await requirePublisher(wid,actor);
  const {pages,...preview}=await prisma.$transaction(tx=>selection(tx,wid,pid,actor.userId,pageId,branch),{isolationLevel:'RepeatableRead'});
  return {...preview,count:pages.length};
}

export async function publicationCommand(wid:string,pid:string,actor:Actor,match:string|undefined,input:Record<string,unknown>) {
  await requirePublisher(wid,actor);
  const pageId=text(input.pageId,'page'), action=input.action;
  if (!['release','withdraw','rollback'].includes(String(action))) invalid('Unknown publication action');
  const branch=input.scope==='branch';
  const inspect=(tx:Tx)=>selection(tx,wid,pid,actor.userId,pageId,branch);
  if(action!=='rollback'){
    await read(wid,pid,actor);
    await prisma.$transaction(inspect,{isolationLevel:'RepeatableRead'});
  }
  return change(wid,pid,actor,match,'PORTAL_PUBLICATION_'+String(action).toUpperCase(),async(tx)=>{
    const snapshot=action==='rollback'?null:await inspect(tx);
    if(snapshot && snapshot.digest!==input.digest)throw new RegistryError(409,'The preview has changed. Review the refreshed selection and confirm again.');
    if(action==='release' && snapshot?.blockers.length)invalid('Resolve all publication blockers first.');
    if(action==='withdraw'){
      await tx.portalPublication.updateMany({where:{portalId:pid,pageId:{in:snapshot!.pages.map(p=>p.pageId)}},data:{currentGeneration:null}});
      return {publishedEpoch:{increment:1}};
    }
    for(const current of snapshot?.pages||[null]){
      const currentId=current?.pageId||pageId;
    const found=await tx.portalPublication.findUnique({where:{portalId_pageId:{portalId:pid,pageId:currentId}},include:{releases:{orderBy:{generation:'desc'},take:1}}});
    let title:string,safeText:string,versionNumber:number,parentId:string|null,indexable:boolean;
    let files:{id:string;checksum:string;name:string}[];
    if(action==='rollback'){
      if(!found || !Number.isSafeInteger(input.generation))invalid('Choose a previous release');
      const release=await tx.portalRelease.findUnique({where:{publicationId_generation:{publicationId:found.id,generation:Number(input.generation)}},include:{assets:{select:attachments}}});
      if(!release || release.approvedAssetCount!==release.assets.length || !await tx.wikiPage.count({where:{id:pageId,...sourceScope(wid)}}))throw unavailable();
      ({title,safeText,versionNumber,parentId,indexable}=release);
      files=release.assets.map(a=>{
        if(a.link.ownerId!==pageId || a.link.ownerType!=='WIKI_PAGE' || a.link.kind!=='WIKI_ATTACHMENT' || a.link.file.deletedAt || a.checksum!==a.link.file.checksumSha256)invalid('A previous attachment has changed');
        return {id:a.link.id,checksum:a.checksum,name:a.name};
      });
    }else{
      const p=current!;
      ({title,safeText,versionNumber}=p);
      const parent=p.parent&&await tx.portalPublication.findFirst({where:{portalId:pid,pageId:p.parent,currentGeneration:{not:null},page:sourceScope(wid)},select:{id:true}});
      parentId=parent?parent.id:null;
      indexable=input.indexable===true;
      files=p.files.map(f=>({id:f.id,checksum:f.file.checksumSha256!,name:f.file.originalFileName}));
    }
    if(action==='rollback' && parentId){
      const tree=await liveArticles(tx,wid,pid);
      let parent=tree.find(row=>row.id===parentId);
      if(!parent)invalid('Choose a published parent');
      while(parent){if(parent.id===found?.id)invalid('Publication hierarchy cannot contain a cycle');const nextId:string|null=parent.parentId;parent=tree.find(row=>row.id===nextId);}
    }
    const slug=action==='rollback' && found ? found.slug : text(currentId===pageId?input.slug??current?.slug:current?.slug,'slug',80);
    const reservation=await tx.portalPublicationPath.findUnique({where:{portalId_slug:{portalId:pid,slug}}});
    if(reservation && reservation.publicationId!==found?.id)throw new RegistryError(409,'This article path is already reserved');
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || ['tree','search'].includes(slug))invalid('Choose another public slug');
    const publication=found || await tx.portalPublication.create({data:{portalId:pid,pageId:currentId,slug}});
    if(!reservation)await tx.portalPublicationPath.create({data:{portalId:pid,slug,publicationId:publication.id}});
    const generation=(found?.releases[0]?.generation || 0)+1;
    await tx.portalRelease.create({data:{publicationId:publication.id,generation,title,safeText,versionNumber,parentId,indexable,siblingOrder:current?.order??0,rollbackGeneration:action==='rollback'?Number(input.generation):null,approvedAssetCount:files.length,releasedBy:actor.userId,
      assets:{create:files.map(f=>({linkId:f.id,checksum:f.checksum,name:f.name}))}}});
    await tx.portalPublication.update({where:{id:publication.id},data:{currentGeneration:generation,slug}});
    }
    return {publishedEpoch:{increment:1}};
  },true);
}

export async function liveArticles(tx:Tx,wid:string,pid:string) {
  type Live = { publicationId:string; id:string; slug:string; title:string; safeText:string;
    parentId:string|null; indexable:boolean; releasedAt:Date; pageId:string; paths:string[] };
  // Resolve the pinned version, current workspace and path reservations in one database snapshot.
  const live=await tx.$queryRaw<Live[]>`
    SELECT p.id AS "publicationId", p.slug, p."pageId", r.id, r.title, r."safeText",
           r."parentId", r.indexable, r."releasedAt",
           ARRAY(SELECT h.slug FROM "PortalPublicationPath" h WHERE h."publicationId" = p.id) AS paths
      FROM "PortalPublication" p
      JOIN "PortalRelease" r ON r."publicationId" = p.id AND r.generation = p."currentGeneration"
      JOIN "WikiPage" w ON w.id = p."pageId" AND w."archivedAt" IS NULL
      JOIN "WikiSpace" s ON s.id = w."wikiSpaceId" AND s."deletedAt" IS NULL
     WHERE p."portalId" = ${pid} AND s."workspaceId" = ${wid}
     ORDER BY r."siblingOrder",r.title,p.id`;
  const parents=new Map(live.map(row=>[row.publicationId,row.parentId]));
  const visible=live.filter(row=>{
    let parent=row.parentId;
    const seen=new Set<string>();
    while(parent){if(!parents.has(parent))break;if(seen.has(parent))return false;seen.add(parent);parent=parents.get(parent) || null;}
    return true;
  }).map(r=>({id:r.publicationId,releaseId:r.id,slug:r.slug,pageId:r.pageId,paths:r.paths,title:r.title,safeText:r.safeText,parentId:r.parentId&&parents.has(r.parentId)?r.parentId:null,indexable:r.indexable,updatedAt:r.releasedAt}));
  const canonical = new Map(visible.flatMap(a=>a.paths.map(path=>[path,a.slug] as const)));
  return visible.map(a=>({...a,safeText:a.safeText.replace(articleLink,(_original,label,slug)=>
    canonical.has(slug)?'['+label+'](/docs/'+canonical.get(slug)+')':label)}));
}

export async function readAsset(wid:string,pid:string,key:string){
  const meta=await prisma.$transaction(async tx=>{
    const a=await tx.portalReleaseAsset.findUnique({where:{id:key},include:{release:{include:{publication:true}},link:{include:{file:true}}}});
    if(!a || a.release.publication.portalId!==pid || a.link.ownerId!==a.release.publication.pageId || a.link.ownerType!=='WIKI_PAGE' || a.link.kind!=='WIKI_ATTACHMENT' ||
      a.link.file.deletedAt || a.link.file.checksumSha256!==a.checksum || !(await liveArticles(tx,wid,pid)).some(r=>r.releaseId===a.releaseId))throw unavailable();
    return {name:a.name,checksum:a.checksum,storageKey:a.link.file.storageKey};
  });
  const bytes=await getStorageAdapter().getObject(meta.storageKey);
  if(createHash('sha256').update(bytes).digest('hex')!==meta.checksum)throw unavailable();
  return {name:meta.name,bytes};
}
