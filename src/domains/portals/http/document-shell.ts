import sanitizeHtml from 'sanitize-html';
import {marked} from 'marked';
import type { Response } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { liveArticles } from '../core/publication.js';
import { portalOrigin, type HostPortal } from '../core/identity.js';
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const anonymous=(p:HostPortal)=>p.type==='DOCUMENTATION' && p.mode==='PUBLIC';
export async function metadata(path:string,p:HostPortal,res:Response){
  const root=portalOrigin(p);
  const rows=anonymous(p)?await liveArticles(prisma,p.workspaceId,p.id):[];
  const articlePath=(slug:string)=>p.basePath?.startsWith('/help/docs/') ? p.basePath+'/articles/'+slug : (p.basePath||'')+'/docs/'+slug;
  if(path==='/robots.txt'){
    const allowed=rows.filter(a=>a.indexable);
    res.type('text/plain').send('User-agent: *\nDisallow: /\n'+allowed.map(a=>'Allow: '+articlePath(a.slug)+'$').join('\n')+(allowed.length?'\nSitemap: '+root+'/sitemap.xml':'')+'\n');return;
  }
  if(!anonymous(p)){res.sendStatus(404);return;}
  res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+rows.filter(a=>a.indexable).map(a=>'<url><loc>'+escape(portalOrigin(p)+(p.basePath?.startsWith('/help/docs/')?'/articles/':'/docs/')+a.slug)+'</loc></url>').join('')+'</urlset>');
}
export async function decorateDocument(template:string,p:HostPortal,path:string){
  const slug=path.match(/^\/docs\/([a-z0-9-]+)$/)?.[1];
  if(!slug || !anonymous(p))return template.replace('<title>Workspace portal</title>','<title>'+escape(p.name)+'</title>');
  const article=(await liveArticles(prisma,p.workspaceId,p.id)).find(r=>r.paths.includes(slug));
  if(!article)return null;
  const articleHref=(value:string)=>p.basePath?.startsWith('/help/docs/') ? p.basePath+'/articles/'+value : (p.basePath||'')+'/docs/'+value;
  if(article.slug!==slug)return {redirect:articleHref(article.slug)};
  const body=sanitizeHtml(marked.parse(article.safeText,{async:false,gfm:true}),{
    allowedTags:['p','ul','ol','li','strong','em','del','blockquote','hr','br','pre','code','h1','h2','h3','h4','h5','h6','table','thead','tbody','tr','th','td','a'],
    allowedAttributes:{a:['href','rel']},allowProtocolRelative:false,allowedSchemes:['https'],
    transformTags:{a:(_,attrs)=>{
      const href=attrs.href||'';
      return {tagName:'a',attribs:{href:/^\/docs\/[a-z0-9-]+$/.test(href)?articleHref(href.slice(6)):href.startsWith('https://')?href:'',rel:'noreferrer noopener'}};
    }}
  });
  const main='<main id="initial-article"><div class="reader"><nav></nav><article><h1>'+escape(article.title)+'</h1>'+body+'</article></div></main>';
  return template.replace(/<title>[^<]*<\/title>/,'<title>'+escape(article.title)+'</title>')
    .replace(/<meta name="robots" content="noindex"\s*\/?>/,'<meta name="robots" content="'+(article.indexable?'index,follow':'noindex')+'">')
    .replace('</head>','<meta name="description" content="'+escape(article.safeText.slice(0,180))+'"><link rel="canonical" href="'+escape(portalOrigin(p)+path)+'"></head>')
    .replace('<div id="portal"></div>',()=>main+'<div id="portal"></div>');
}
