import {createHash} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {RegistryError} from './validation.js';

type Tx=Prisma.TransactionClient;
const limit=Math.max(1,Math.min(500,Number.parseInt(process.env.PORTAL_BRANCH_LIMIT||'50',10)||50));
const url=/\[([^\]\n]+)\]\((https:\/\/[^\s<>]+|\/docs\/[a-z0-9-]+)\)/g;
export async function selection(tx:Tx,wid:string,pid:string,userId:string,root:string,branch:boolean){
  const scope={archivedAt:null,wikiSpace:{workspaceId:wid,deletedAt:null}};
  const select={id:true,parentPageId:true,sortOrder:true,title:true,versionNumber:true,
    _count:{select:{children:{where:scope}}},
    publishedRevisions:{orderBy:{versionNumber:'desc' as const},take:1,select:{contentMarkdown:true,versionNumber:true}},
    portalPublications:{where:{portalId:pid},select:{slug:true,currentGeneration:true}}};
  const rows=await tx.wikiPage.findMany({where:{...scope,id:root},select});
  if(!rows.length)throw new RegistryError(404,'Page unavailable');
  let parents=[root];
  const seen=new Set(parents);
  while(branch&&parents.length){
    const children=await tx.wikiPage.findMany({where:{...scope,parentPageId:{in:parents}},select,
      orderBy:[{sortOrder:'asc'},{id:'asc'}],take:limit+1-rows.length});
    if(rows.length+children.length>limit)throw new RegistryError(422,'Select a smaller branch. The maximum is '+limit+' pages including the selected page.');
    for(const child of children){
      if(seen.has(child.id))throw new RegistryError(422,'Check the page hierarchy.');
      seen.add(child.id);
    }
    rows.push(...children);
    parents=children.filter(r=>r._count.children).map(r=>r.id);
  }
  const [links,live]=await Promise.all([
    tx.storedFileLink.findMany({where:{ownerType:'WIKI_PAGE',ownerId:{in:[...seen]},kind:'WIKI_ATTACHMENT',file:{deletedAt:null}},
      orderBy:{id:'asc'},select:{id:true,ownerId:true,file:{select:{mimeType:true,originalFileName:true,sizeBytes:true,checksumSha256:true}}}}),
    tx.portalPublication.findMany({where:{portalId:pid,currentGeneration:{not:null},page:scope},select:{slug:true,paths:{select:{slug:true}}}})
  ]);
  const slugs=new Set(live.flatMap(p=>p.paths.map(v=>v.slug).concat(p.slug)));
  const slugFor=(r:typeof rows[number])=>r.portalPublications[0]?.slug||
    (r.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,60).replace(/^-|-$/g,'')||'page')+'-'+r.id.slice(0,8);
  for(const r of rows)slugs.add(slugFor(r));
  const pages=rows.map(r=>{
    const warnings:string[]=[];
    const revision=r.publishedRevisions[0],raw=revision?.contentMarkdown||'';
    if(!revision||revision.versionNumber!==r.versionNumber)warnings.push('Publish the current wiki revision first.');
    if(raw.length>120000)warnings.push('Shorten this article to 120,000 characters.');
    const files=links.filter(l=>l.ownerId===r.id);
    for(const {file:f} of files)if(!f.checksumSha256||f.sizeBytes>8388608||
      !/^(?:image\/(?:jpeg|png|webp)|text\/(?:plain|csv)|application\/(?:pdf|zip|vnd\.openxmlformats-officedocument\.[\w.]+))$/.test(f.mimeType))
      warnings.push('Unsupported or unverified attachment: '+f.originalFileName);
    const safeText=raw.replace(/!\[([^\]]*)\]\(\/api\/wiki\/[^)\s]+\)/g,(match,alt)=>{
      const asset=files.find(f=>match.includes('/'+f.id+')')&&f.file.mimeType.startsWith('image/'));
      return asset?'[Image: '+alt+']':match;
    });
    const stripped=safeText.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm,'').replace(url,(_,label,href:string)=>{
      if(href.startsWith('/docs/')&&!slugs.has(href.slice(6)))warnings.push('Link points to an unpublished article.');
      return label;
    });
    if(/\{\{|<\/?[\w!]|\[\[|(?:^|\s)@[\w[{]|!\[|\]\(|^\s*\[[^\]]+\]:|(?:\/api\/|\/workspaces\/)/im.test(stripped))
      warnings.push('Remove private embeds, unsupported macros, mentions, HTML or unapproved links.');
    return {pageId:r.id,parent:r.parentPageId,order:r.sortOrder,title:r.title,versionNumber:r.versionNumber,
      slug:slugFor(r),live:r.portalPublications[0]?.currentGeneration,childCount:r._count.children,safeText,files,warnings};
  });
  const digest=createHash('sha256').update(JSON.stringify([wid,pid,userId,branch,pages])).digest('hex');
  return {...pages[0],digest,pages,blockers:pages.filter(p=>p.warnings.length).map(({pageId,title,warnings})=>({pageId,title,warnings}))};
}
