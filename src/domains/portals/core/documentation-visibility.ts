import {createHash, randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {assertWikiEdit} from '../../wiki/wiki-authz.js';
import type {Actor} from './registry.js';
import {RegistryError, revision, body, invalid} from './validation.js';

const limit = Math.max(1, Math.min(500, Number(process.env.PORTAL_BRANCH_LIMIT) || 50));
const missing = () => new RegistryError(404,'Documentation page unavailable');

async function selection(tx:Prisma.TransactionClient, wid:string, pageId:string, actorId:string) {
  const portal = await tx.workspacePortal.findFirst({
    where:{workspaceId:wid,type:{in:['DOCUMENTATION','SERVICE_DESK']},archivedAt:null,workspace:{type:{in:['DOCUMENTATION','SERVICE_DESK']},lifecycleStatus:'ACTIVE'}},
    select:{id:true,type:true,slugReservations:{where:{directory:'DOCUMENTATION',expiresAt:null},select:{normalizedSlug:true}},slug:true,revision:true,portalAccess:true,desiredEnabled:true}
  });
  if (!portal) throw missing();
  const docsSlug=portal.type==='DOCUMENTATION'?portal.slug:portal.slugReservations[0]?.normalizedSlug;
  if(!docsSlug)throw missing();
  const pages = await tx.wikiPage.findMany({
    where:{archivedAt:null,wikiSpace:{workspaceId:wid,deletedAt:null}},
    select:{id:true,title:true,parentPageId:true,versionNumber:true,sortOrder:true,
      portalPublications:{where:{portalId:portal.id},select:{id:true,slug:true,publishedAt:true}}},
    orderBy:[{sortOrder:'asc'},{id:'asc'}]
  });
  const root = pages.find(p=>p.id===pageId);
  if (!root) throw missing();
  const children = new Map<string,typeof pages>();
  for (const page of pages) {
    if (!page.parentPageId) continue;
    const list = children.get(page.parentPageId) ?? [];
    list.push(page);
    children.set(page.parentPageId,list);
  }
  const rows = [root];
  const seen = new Set([root.id]);
  for (const parent of rows) {
    for (const child of children.get(parent.id) ?? []) {
      if (seen.has(child.id)) throw new RegistryError(409,'Check the page hierarchy');
      rows.push(child);
      seen.add(child.id);
    }
  }
  const digest = createHash('sha256').update(JSON.stringify([wid,actorId,pageId,portal,rows])).digest('hex');
  return {portal,rows,summary:{digest,revision:portal.revision,access:portal.portalAccess,
    enabled:portal.desiredEnabled,published:!!root.portalPublications[0]?.publishedAt,
    url:root.portalPublications[0]?.publishedAt?'/help/docs/'+docsSlug+'/articles/'+root.portalPublications[0].slug:null,
    title:root.title,descendants:rows.length-1,limit}};
}

export async function documentationVisibility(wid:string,pageId:string,actor:Actor,change?:{input:unknown;match?:string}) {
  await assertWikiEdit({userId:actor.userId,globalRole:actor.globalRole},wid);
  if (!change) return (await selection(prisma,wid,pageId,actor.userId)).summary;
  const fields = body(change.input,['published','includeSubpages','digest']);
  if (typeof fields.published !== 'boolean' || typeof fields.includeSubpages !== 'boolean') invalid('Specify visibility and scope');
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "WorkspacePortal" WHERE "workspaceId"=${wid} FOR UPDATE`;
    const {portal,rows,summary} = await selection(tx,wid,pageId,actor.userId);
    revision(change.match,portal.revision);
    if (fields.digest !== summary.digest || fields.published === summary.published)
      throw new RegistryError(409,'The selection changed. Review the page and try again.');
    const targets = fields.includeSubpages ? rows : rows.slice(0,1);
    if (targets.length > limit) throw new RegistryError(422,'Select a smaller branch of up to '+limit+' pages.');
    const publishedAt = fields.published ? new Date() : null;
    for (const page of targets) {
      const old = page.portalPublications[0];
      if (!!old?.publishedAt === !!publishedAt) continue;
      if (old) {
        await tx.portalPublication.update({where:{id:old.id},data:{publishedAt}});
      } else {
        const stem = page.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,60).replace(/^-|-$/g,'') || 'article';
        const slug = stem+'-'+randomUUID().slice(0,8);
        await tx.portalPublication.create({data:{portalId:portal.id,pageId:page.id,slug,publishedAt,
          paths:{create:{portalId:portal.id,slug}}}});
      }
    }
    await tx.workspacePortal.update({where:{id:portal.id},data:{revision:{increment:1},publishedEpoch:{increment:1}}});
    await tx.auditLog.create({data:{actorId:actor.userId,targetId:pageId,targetType:'WikiPage',
      action:publishedAt?'DOCUMENTATION_PUBLISHED':'DOCUMENTATION_WITHDRAWN',
      data:{workspaceId:wid,pages:targets.map(row=>row.id)}}});
    return (await selection(tx,wid,pageId,actor.userId)).summary;
  },{isolationLevel:'Serializable',timeout:15000});
}
