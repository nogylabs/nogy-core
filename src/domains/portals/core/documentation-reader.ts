import {createHash} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {marked} from 'marked';
import prisma from '../../../platform/persistence/prisma.js';
import {getStorageAdapter} from '../../../platform/storage/storage.service.js';
import {RegistryError} from './validation.js';

const maxBytes = 8*1024*1024;
const unavailable = () => new RegistryError(404,'Attachment unavailable');
type Asset = {id:string;name:string;image:boolean;checksum:string;storageKey:string};
type Target = {slug:string;title:string};
const label = (s:string) => s.replace(/[\[\]\\\r\n<>]/g,' ');
const internal = /(?:https?:\/\/[^\s/]+)?\/(?:api|workspaces|settings)\/[^\s)<>"]+/gi;
const LAYOUT_PRESETS = new Set(['100','50/50','30/70','70/30','33/33/33']);
const CALLOUT_TYPES = new Set(['info','warning','decision','success','tip']);
type FilterCtx = {
  links:Map<string,Target>;
  children:Target[];
  assets:Map<string,Asset>;
  files:Map<string,Asset>;
  allowLayout:boolean;
};

function unescapeLayoutJsonBody(body:string){
  return body.replace(/\\u007b\\u007b/gi,'{{').replace(/\\u007d\\u007d/gi,'}}');
}
function escapeLayoutJsonBody(json:string){
  return json.replace(/\{\{/g,'\\u007b\\u007b').replace(/\}\}/g,'\\u007d\\u007d');
}
function macroAttrs(raw:string){
  const out:Record<string,string>={};
  for(const match of raw.matchAll(/(\w+)="([^"]*)"/g)) out[match[1]]=match[2];
  return out;
}
function protectFences(source:string){
  const fences:string[]=[];
  const text=source.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm,block=>{
    fences.push(block);
    return `\u0000FENCE${fences.length-1}\u0000`;
  });
  return {text,fences};
}
function restoreFences(text:string,fences:string[]){
  return text.replace(/\u0000FENCE(\d+)\u0000/g,(_,i)=>fences[Number(i)]||'');
}

function columnBlocksToMarkdown(blocks:unknown[]):string{
  return blocks.map(block=>{
    if(!block || typeof block!=='object') return '';
    const row=block as {type?:string;markdown?:unknown;content?:unknown;raw?:unknown};
    if(row.type==='layout') return '';
    if(typeof row.markdown==='string') return row.markdown;
    if(typeof row.content==='string'){
      if(row.type==='heading') return `### ${row.content}`;
      if(row.type==='callout') return `{{callout type="info"}}\n${row.content}\n{{/callout}}`;
      return row.content;
    }
    if(typeof row.raw==='string') return row.raw;
    return '';
  }).filter(Boolean).join('\n\n');
}

function parseLayout(attrs:Record<string,string>, body:string){
  if(attrs.version!=='1' || !LAYOUT_PRESETS.has(attrs.preset||'')) return null;
  const trimmed=body.trim();
  if(!trimmed || trimmed.length>200000) return null;
  try{
    const parsed=JSON.parse(unescapeLayoutJsonBody(trimmed)) as {columns?:unknown};
    if(!parsed || !Array.isArray(parsed.columns)) return null;
    const expected=attrs.preset==='100'?1:attrs.preset==='33/33/33'?3:2;
    if(parsed.columns.length!==expected) return null;
    const columns:{markdown:string}[]=[];
    for(const col of parsed.columns){
      if(!col || typeof col!=='object' || !Array.isArray((col as {blocks?:unknown}).blocks)) return null;
      const blocks=(col as {blocks:unknown[]}).blocks;
      if(blocks.some(b=>b && typeof b==='object' && (b as {type?:string}).type==='layout')) return null;
      const markdown=columnBlocksToMarkdown(blocks);
      if(/\{\{\s*layout\b/i.test(markdown)) return null;
      columns.push({markdown});
    }
    return {preset:attrs.preset!,ratio:attrs.ratio,columns};
  }catch{return null;}
}

function filterMarkdown(source:string, ctx:FilterCtx):string{
  const {text,fences}=protectFences(source.replace(/\r\n?/g,'\n'));
  const fileLink = (asset:Asset, image:boolean, alt:string) => {
    const preview = image && asset.image;
    return (preview?'!':'')+'['+label(alt || asset.name)+'](/assets/'+asset.id+(preview?'/preview':'')+')';
  };
  let blocks=text;
  if(ctx.allowLayout){
    blocks=blocks.replace(/\{\{layout\b([^}]*)\}\}([\s\S]*?)\{\{\/layout\}\}/g,(_,raw:string,body:string)=>{
      const parsed=parseLayout(macroAttrs(raw), body);
      if(!parsed) return '';
      const columns=parsed.columns.map(col=>({markdown:filterMarkdown(col.markdown,{...ctx,allowLayout:false})}));
      const payload=escapeLayoutJsonBody(JSON.stringify({columns}));
      const ratio=parsed.ratio?` ratio="${parsed.ratio.replace(/[^\d]/g,'')}"`:'';
      return `\n{{layout version="1" preset="${parsed.preset}"${ratio}}}\n${payload}\n{{/layout}}\n`;
    });
  }else{
    blocks=blocks.replace(/\{\{layout\b[^}]*\}\}[\s\S]*?\{\{\/layout\}\}/g,'');
  }
  blocks=blocks.replace(/\{\{callout\b([^}]*)\}\}([\s\S]*?)\{\{\/callout\}\}/g,(_,raw:string,body:string)=>{
    const typeRaw=(macroAttrs(raw).type||'info').toLowerCase();
    const type=CALLOUT_TYPES.has(typeRaw)?typeRaw:'info';
    const inner=filterMarkdown(body,{...ctx,allowLayout:false});
    return `\n{{callout type="${type}"}}\n${inner.trim()}\n{{/callout}}\n`;
  });
  blocks=blocks
    .replace(/\{\{([\w-]+)[^}]*\}\}([\s\S]*?)\{\{\/\1\}\}/g,(raw,kind:string)=>kind==='layout'||kind==='callout'?raw:'')
    .replace(/\{\{([^{}]*)\}\}/g,(raw,token:string)=>{
      const kind = token.trim().split(/\s/)[0];
      if (kind==='layout'||kind==='/layout'||kind==='callout'||kind==='/callout') return raw;
      if (kind==='child-pages') return ctx.children.map(c=>'- ['+label(c.title)+'](/docs/'+c.slug+')').join('\n');
      if (kind==='attachments-list') return [...ctx.assets.values()].map(a=>'- '+fileLink(a,false,a.name)).join('\n');
      if (kind==='toc') return '\n[Contents](#contents)\n';
      return '';
    })
    .replace(/<img\b[^>]*>/gi,raw=>{
      const id=raw.match(/src="\/api\/wiki\/attachments\/([\w-]+)\/download[^"]*"/i)?.[1];
      const asset=id && ctx.assets.get(id);
      return asset?'\n'+fileLink(asset,true,raw.match(/alt="([^"]*)"/)?.[1]||'')+'\n':'';
    })
    .replace(/<\/?(?:figure|div|figcaption|p|span)\b[^>]*>/gi,'')
    .replace(/(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g,(raw,prefix,text:string,href:string)=>{
      const id=href.match(/^\/api\/wiki\/attachments\/([\w-]+)\/download(?:\?.*)?$/)?.[1];
      const asset=id && ctx.assets.get(id);
      if(asset) return fileLink(asset,!!prefix,text);
      const path=href.split(/[?#]/)[0];
      const target=ctx.links.get(path) || ctx.links.get(path.replace(/^\/workspaces\/[^/]+\/wiki\//,'/wiki/'));
      if(target) return '['+label(text)+'](/docs/'+target.slug+')';
      if (/^\/assets\/[a-f0-9]{64}(?:\/preview)?$/.test(href) || (!prefix && /^(https:\/\/|#)/.test(href))) return raw;
      return '';
    })
    .replace(/\{\{([^\n]*?)\}\}/g,(raw,token:string)=>{
      const kind=token.trim().split(/\s/)[0];
      if(kind==='layout'||kind==='/layout'||kind==='callout'||kind==='/callout') return raw;
      return '';
    })
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,'')
    .replace(internal,'')
    .replace(/^\s*\[[^\]]+\]:.*$/gm,'')
    .replace(/<!--[\s\S]*?-->/g,'')
    .replace(/<\/?[a-zA-Z][^>\n]*>/g,'')
    .replace(/^```mermaid[^\n]*\n([\s\S]*?)^```/gim,(raw,diagram:string)=>
      /%%\{|^\s*(click|---)\b|https?:|javascript:/im.test(diagram)?'':raw);
  const restored=restoreFences(blocks,fences);
  const byKey=new Map([...ctx.assets.values()].map(a=>[a.id,a]));
  marked.walkTokens(marked.lexer(publicPlainText(restored)),token=>{
    if(token.type!=='image' && token.type!=='link')return;
    const key=token.href.match(/^\/assets\/([a-f0-9]{64})(?:\/preview)?$/)?.[1];
    if(key && byKey.has(key))ctx.files.set(key,byKey.get(key)!);
  });
  return restored;
}

export function publicPlainText(source:string):string{
  return source
    .replace(/\{\{layout\b[^}]*\}\}([\s\S]*?)\{\{\/layout\}\}/g,(_,body:string)=>{
      try{
        const parsed=JSON.parse(unescapeLayoutJsonBody(body.trim())) as {columns?:{markdown?:string}[]};
        return (parsed.columns||[]).map(col=>publicPlainText(col.markdown||'')).join('\n');
      }catch{return '';}
    })
    .replace(/\{\{callout\b[^}]*\}\}([\s\S]*?)\{\{\/callout\}\}/g,(_,body:string)=>publicPlainText(body))
    .replace(/\{\{[^\n]*?\}\}/g,'');
}

function renderMarkdownHtml(markdown:string){
  return marked.parse(markdown,{async:false,gfm:true}) as string;
}

export function publicArticleHtml(source:string):string{
  const {text,fences}=protectFences(source.replace(/\r\n?/g,'\n'));
  const rendered=text
    .replace(/\{\{layout\b([^}]*)\}\}([\s\S]*?)\{\{\/layout\}\}/g,(_,raw:string,body:string)=>{
      const attrs=macroAttrs(raw);
      try{
        const parsed=JSON.parse(unescapeLayoutJsonBody(body.trim())) as {columns?:{markdown?:string}[]};
        const preset=LAYOUT_PRESETS.has(attrs.preset||'')?attrs.preset!:'50/50';
        const cols=(parsed.columns||[]).map(col=>`<div class="wiki-layout-column">${publicArticleHtml(col.markdown||'')}</div>`).join('');
        const ratio=attrs.ratio && /^\d+$/.test(attrs.ratio)?` wiki-layout-ratio-${attrs.ratio}`:'';
        return `<div class="wiki-layout-block"><div class="wiki-layout-grid wiki-layout-${preset.replace('/','-')}${ratio}">${cols}</div></div>`;
      }catch{return '';}
    })
    .replace(/\{\{callout\b([^}]*)\}\}([\s\S]*?)\{\{\/callout\}\}/g,(_,raw:string,body:string)=>{
      const typeRaw=(macroAttrs(raw).type||'info').toLowerCase();
      const type=CALLOUT_TYPES.has(typeRaw)?typeRaw:'info';
      return `<div class="wiki-callout wiki-callout-${type}"><div class="wiki-callout-body"><span class="wiki-callout-label">${type.toUpperCase()}</span><div class="wiki-callout-text">${publicArticleHtml(body)}</div></div></div>`;
    });
  return renderMarkdownHtml(restoreFences(rendered,fences));
}

// Resolve links before serialization. Staff-only nodes never reach a public client.
export function displayMarkdown(source:string, links:Map<string,Target>, children:Target[], assets:Map<string,Asset>) {
  const files = new Map<string,Asset>();
  const safeText=filterMarkdown(source,{links,children,assets,files,allowLayout:true});
  return {safeText,files:[...files.values()]};
}

export async function liveArticles(tx:Prisma.TransactionClient,wid:string,pid:string) {
  const pages=await tx.wikiPage.findMany({
    where:{archivedAt:null,wikiSpace:{workspaceId:wid,deletedAt:null,workspace:{lifecycleStatus:'ACTIVE'}}},
    select:{id:true,parentPageId:true,sortOrder:true,slug:true,routeCode:true,
      portalPublications:{where:{portalId:pid,publishedAt:{not:null},portal:{type:{in:['DOCUMENTATION','SERVICE_DESK']},workspaceId:wid,archivedAt:null}},
        select:{id:true,slug:true,paths:{select:{slug:true}},page:{select:{title:true,contentMarkdown:true,updatedAt:true}}}}},
    orderBy:[{sortOrder:'asc'},{title:'asc'},{id:'asc'}]
  });
  const groups=new Map<string|null,typeof pages>();
  for(const page of pages){
    const group=groups.get(page.parentPageId) || [];
    group.push(page);
    groups.set(page.parentPageId,group);
  }
  const ordered:{id:string;slug:string;pageId:string;paths:string[];title:string;parentId:string|null;updatedAt:Date;source:string;indexable:boolean}[]=[];
  const links=new Map<string,Target>();
  const pending=(groups.get(null)||[]).map(page=>({page,parentId:null as string|null})).reverse();
  while(pending.length){
    const {page,parentId}=pending.pop()!;
    const pub=page.portalPublications[0];
    if(pub){
      const paths=[pub.slug,...pub.paths.map(p=>p.slug)];
      const target={slug:pub.slug,title:pub.page.title};
      ordered.push({...target,id:pub.id,pageId:page.id,paths,parentId,source:pub.page.contentMarkdown,updatedAt:pub.page.updatedAt,indexable:false});
      for(const slug of paths)links.set('/docs/'+slug,target);
      for(const slug of [page.id,page.slug,page.routeCode,page.slug+'-'+page.routeCode]) links.set('/wiki/'+slug,target);
    }
    for(const child of [...(groups.get(page.id)||[])].reverse())pending.push({page:child,parentId:pub?.id || parentId});
  }
  const attachments=await tx.storedFileLink.findMany({
    where:{ownerId:{in:ordered.map(r=>r.pageId)},ownerType:'WIKI_PAGE',kind:'WIKI_ATTACHMENT',
      file:{deletedAt:null,checksumSha256:{not:null},sizeBytes:{lte:maxBytes}}},
    select:{id:true,ownerId:true,file:{select:{id:true,storageKey:true,originalFileName:true,mimeType:true,checksumSha256:true}}},
    orderBy:{id:'asc'}
  });
  const byPage=new Map<string,Map<string,Asset>>();
  for(const {id,ownerId,file} of attachments){
    const assets=byPage.get(ownerId) || new Map<string,Asset>();
    const checksum=file.checksumSha256!;
    assets.set(file.id,{id:createHash('sha256').update([pid,ownerId,id,checksum].join('/')).digest('hex'),
      name:file.originalFileName,image:/^image\/(png|jpeg|webp|gif)$/.test(file.mimeType),checksum,storageKey:file.storageKey});
    byPage.set(ownerId,assets);
  }
  return ordered.map(({source,...row})=>({...row,...displayMarkdown(source,links,ordered.filter(c=>c.parentId===row.id),byPage.get(row.pageId)||new Map())}));
}

export async function readAsset(wid:string,pid:string,key:string) {
  if(!/^[a-f0-9]{64}$/.test(key))throw unavailable();
  const file=(await liveArticles(prisma,wid,pid)).flatMap(r=>r.files).find(f=>f.id===key);
  if(!file)throw unavailable();
  const bytes=await getStorageAdapter().getObject(file.storageKey);
  if(bytes.length>maxBytes || createHash('sha256').update(bytes).digest('hex')!==file.checksum)throw unavailable();
  return {name:file.name,bytes};
}
