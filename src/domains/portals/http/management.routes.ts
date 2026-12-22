import {documentationVisibility} from '../core/documentation-visibility.js';
import {liveArticles} from '../core/documentation-reader.js';
import {WorkspaceAuthzError} from '../../../platform/authz/workspace-authz.errors.js';
import {replaceLogo} from '../core/portal-brand.js';
import {patchHelpCentre, readHelpCentre} from '../core/help-centre-settings.js';
import {readHelpCentreLogo, replaceHelpCentreLogo} from '../core/help-centre-brand.js';
import * as desk from '../core/support.js';
import { policy as slaPolicy } from '../core/service-clock.js';
import { Router, type Request, type Response, type RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { authenticateToken, requireAdminReadOnlyOrSystemAdmin, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError } from '../core/validation.js';
import { candidates, publicationCommand, previewRelease } from '../core/publication.js';

import { rotate, retry } from '../core/checks.js';
import * as registry from '../core/registry.js';
import * as customers from '../core/customer-directory.js';

type AuthenticatedRequest = Request & { user: registry.Actor & { globalRole?: string } };

function handle(run: (req: AuthenticatedRequest, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    run(req as AuthenticatedRequest, res).catch((err: unknown) => {
      if(err instanceof WorkspaceAuthzError) res.status(err.statusCode).json({error:err.message});
      else if(err instanceof Prisma.PrismaClientKnownRequestError && err.code==='P2034'){
        res.status(409).json({error:'The selection changed. Refresh the preview and confirm again.'});
      } else if (err instanceof RegistryError) {
        res.status(err.status).json({ error: err.message });
      } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        res.status(409).json({ error: 'This site identifier, public shortcut or hostname is already reserved' });
      } else {
        console.error('Portal management request failed', err instanceof Error ? err.name : 'Unknown error');
        res.status(500).json({ error: 'Portal management request failed' });
      }
    });
  };
}

export const portalPolicyRouter = Router();
portalPolicyRouter.use(authenticateToken);
portalPolicyRouter.get('/policy', requireAdminReadOnlyOrSystemAdmin, handle(async (req, res) => {
  res.json({ canEdit: !(req as typeof req & { isReadOnly?: boolean }).isReadOnly, policy: await prisma.portalPolicy.findUniqueOrThrow({ where: { id: registry.policyId } }) });
}));
portalPolicyRouter.patch('/policy', requireSystemAdmin, handle(async (req, res) => {
  res.json({ policy: await registry.policyPatch(req.user, req.get('If-Match'), req.body) });
}));
portalPolicyRouter.get('/help-centre', requireAdminReadOnlyOrSystemAdmin, handle(async (req, res) => {
  res.json({ canEdit: !(req as typeof req & { isReadOnly?: boolean }).isReadOnly, ...(await readHelpCentre()) });
}));
portalPolicyRouter.patch('/help-centre', requireSystemAdmin, handle(async (req, res) => {
  await patchHelpCentre(req.user, req.get('If-Match'), req.body);
  res.json({ canEdit: true, ...(await readHelpCentre()) });
}));
portalPolicyRouter.get('/help-centre/logo', requireAdminReadOnlyOrSystemAdmin, handle(async (_req, res) => {
  res.set('Cache-Control', 'no-store').type('image/png').send(await readHelpCentreLogo());
}));
portalPolicyRouter.post('/help-centre/logo', requireSystemAdmin, handle(async (req, res) => {
  await replaceHelpCentreLogo(req.user, req.get('If-Match'), req.body?.image ?? null);
  res.json({ canEdit: true, ...(await readHelpCentre()) });
}));
portalPolicyRouter.post('/reservations/:did/release', requireSystemAdmin, handle(async (req, res) => {
  await registry.release(req.params.did, req.user, req.get('If-Match'), req.body);
  res.sendStatus(204);
}));

export const workspacePortalsRouter = Router({ mergeParams: true });
workspacePortalsRouter.use(authenticateToken);
workspacePortalsRouter.get('/documentation/visibility/:pageId',handle(async(req,res)=>{
  res.json(await documentationVisibility(req.params.wid,req.params.pageId,req.user));
}));
workspacePortalsRouter.post('/documentation/visibility/:pageId',handle(async(req,res)=>{
  res.json(await documentationVisibility(req.params.wid,req.params.pageId,req.user,{input:req.body,match:req.get('If-Match')}));
}));
workspacePortalsRouter.get('/:pid/documentation/tree',handle(async(req,res)=>{
  const portal=await registry.read(req.params.wid,req.params.pid,req.user);
  if(portal.type!=='DOCUMENTATION'&&portal.type!=='SERVICE_DESK')throw new RegistryError(404,'Unavailable');
  const rows=await liveArticles(prisma,req.params.wid,req.params.pid);
  res.json({articles:rows.map(({id,title,slug,parentId,pageId})=>({id,title,slug,parentId,pageId}))});
}));
workspacePortalsRouter.get('/', handle(async (req, res) => {
  res.json(await registry.list(req.params.wid, req.user));
}));
workspacePortalsRouter.post('/', handle(async (req, res) => {
  res.status(201).json({ portal: await registry.create(req.params.wid, req.user, req.body) });
}));
workspacePortalsRouter.get('/workspace-queue',handle(async(req,res)=>{
  res.json(await desk.workspaceQueue(req.params.wid,req.user,req.query));
}));
workspacePortalsRouter.get('/request-types',handle(async(req,res)=>{
  res.json(await desk.workspaceTypes(req.params.wid,req.user));
}));
workspacePortalsRouter.get('/available-domains', handle(async (req,res) => {
  res.json({hosts:await registry.availableDomains(req.params.wid,req.user)});
}));
workspacePortalsRouter.post('/:pid/logo',handle(async(req,res)=>{
  res.json({portal:await replaceLogo(req.params.wid,req.params.pid,req.user,req.get('If-Match'),req.body?.image)});
}));
workspacePortalsRouter.get('/:pid', handle(async (req, res) => {
  res.json({ portal: await registry.read(req.params.wid, req.params.pid, req.user) });
}));
workspacePortalsRouter.patch('/:pid', handle(async (req, res) => {
  res.json({ portal: await registry.patch(req.params.wid, req.params.pid, req.user, req.get('If-Match'), req.body) });
}));
workspacePortalsRouter.post('/:pid/domains', handle(async (req, res) => {
  res.status(201).json({ portal: await registry.attach(req.params.wid, req.params.pid, req.user, req.get('If-Match'), req.body) });
}));
for (const action of ['primary', 'disable', 'detach']) {
  workspacePortalsRouter.post('/:pid/domains/:did/' + action, handle(async (req, res) => {
    const { wid, pid, did } = req.params;
    res.json({ portal: await registry.domainChange(wid, pid, did, req.user, req.get('If-Match'), action, req.body) });
  }));
}

workspacePortalsRouter.post('/:pid/domains/:did/challenge', handle(async (req, res) => {
  const { wid, pid, did } = req.params;
  res.set('Cache-Control', 'no-store').json(await rotate(wid, pid, did, req.user, req.get('If-Match')));
}));
workspacePortalsRouter.post('/:pid/domains/:did/retry', handle(async (req, res) => {
  const { wid, pid, did } = req.params;
  res.json({ portal: await retry(wid, pid, did, req.user, req.get('If-Match')) });
}));

workspacePortalsRouter.use(['/:pid/grants','/:pid/publications'], (req,res,next) => {
  prisma.workspacePortal.findFirst({where:{id:req.params.pid,workspaceId:req.params.wid,type:'SERVICE_DESK'}})
    .then(row => row ? next() : res.sendStatus(404)).catch(next);
});
workspacePortalsRouter.get('/:pid/grants',handle(async(req,res)=>{
  await registry.read(req.params.wid,req.params.pid,req.user);
  const grants=await prisma.portalGrant.findMany({where:{portalId:req.params.pid},select:{id:true,kind:true,revokedAt:true,contact:{select:{id:true,email:true,verifiedAt:true}}},orderBy:{id:'asc'},take:200});
  res.json({grants});
}));
workspacePortalsRouter.post('/:pid/grants',handle(async(req,res)=>{
  await registry.read(req.params.wid,req.params.pid,req.user);
  throw new RegistryError(410,'Access is managed in Portal settings');
}));

workspacePortalsRouter.get('/:pid/publications',handle(async(req,res)=>{
  res.json(await candidates(req.params.wid,req.params.pid,req.user,req.query));
}));
workspacePortalsRouter.get('/:pid/publications/preview/:pageId',handle(async(req,res)=>{
  res.json(await previewRelease(req.params.wid,req.params.pid,req.user,req.params.pageId,req.query.scope==='branch'));
}));
workspacePortalsRouter.post('/:pid/publications',handle(async(req,res)=>{
  res.json({portal:await publicationCommand(req.params.wid,req.params.pid,req.user,req.get('If-Match'),req.body || {})});
}));

workspacePortalsRouter.get('/:pid/desk-organisations',handle(async(req,res)=>{
  res.json(await customers.listDeskOrganisations(req.params.wid,req.params.pid,req.user));
}));
workspacePortalsRouter.post('/:pid/desk-organisations',handle(async(req,res)=>{
  res.status(201).json(await customers.createDeskOrganisation(req.params.wid,req.params.pid,req.user,req.body || {}));
}));
workspacePortalsRouter.get('/:pid/customers',handle(async(req,res)=>{
  res.json(await customers.listDeskCustomers(req.params.wid,req.params.pid,req.user,req.query));
}));
workspacePortalsRouter.get('/:pid/customers/lookup',handle(async(req,res)=>{
  res.json(await customers.lookupDeskCustomer(req.params.wid,req.params.pid,req.user,req.query.email));
}));
workspacePortalsRouter.post('/:pid/customers/add',handle(async(req,res)=>{
  res.json(await customers.addDeskCustomer(req.params.wid,req.params.pid,req.user,req.body || {}));
}));
workspacePortalsRouter.post('/:pid/customers/create',handle(async(req,res)=>{
  res.status(201).json(await customers.createDeskCustomer(req.params.wid,req.params.pid,req.user,req.body || {}));
}));
workspacePortalsRouter.get('/:pid/customers/:cid',handle(async(req,res)=>{
  res.json(await customers.getDeskCustomer(req.params.wid,req.params.pid,req.user,req.params.cid));
}));
workspacePortalsRouter.get('/:pid/customers/:cid/activities',handle(async(req,res)=>{
  res.json(await customers.listDeskCustomerActivities(req.params.wid,req.params.pid,req.user,req.params.cid,req.query));
}));
workspacePortalsRouter.patch('/:pid/customers/:cid/membership',handle(async(req,res)=>{
  res.json(await customers.updateDeskMembership(req.params.wid,req.params.pid,req.user,req.params.cid,req.body || {}));
}));
workspacePortalsRouter.post('/:pid/customers/:cid/access',handle(async(req,res)=>{
  res.json(await customers.setDeskCustomerAccess(req.params.wid,req.params.pid,req.user,req.params.cid,req.body?.disabled===true,req.body?.revision));
}));
workspacePortalsRouter.patch('/:pid/customers/:cid',handle(async(req,res)=>{
  res.json(await customers.editDeskCustomer(req.params.wid,req.params.pid,req.user,req.params.cid,req.body || {}));
}));
workspacePortalsRouter.post('/:pid/customers/:cid/message',handle(async(req,res)=>{
  res.json(await customers.sendDeskCustomerMessage(req.params.wid,req.params.pid,req.user,req.params.cid,req.body || {}));
}));

workspacePortalsRouter.get('/:pid/desk/request-types',handle(async(req,res)=>{
  res.json(await desk.requestSettings(req.params.wid,req.params.pid,req.user));
}));
workspacePortalsRouter.get('/:pid/desk',handle(async(req,res)=>{
  res.json(await desk.staffSettings(req.params.wid,req.params.pid,req.user));
}));
workspacePortalsRouter.post('/:pid/desk',handle(async(req,res)=>{
  const action=req.body?.action;
  if(action==='sla'){
    res.json({portal:await slaPolicy(req.params.wid,req.params.pid,req.user,req.get('If-Match'),req.body || {})});
    return;
  }
  if(action==='listSlaRules'){
    res.json(await (await import('../core/sla-rules.js')).listSlaRules(req.params.wid,req.params.pid,req.user));
    return;
  }
  if(action==='previewSlaRuleChange'){
    const {previewSlaRuleChange}=await import('../core/sla-rules.js');
    res.json(await previewSlaRuleChange(req.params.wid,req.params.pid,req.user,req.body));
    return;
  }
  if(action==='saveSlaRules'){
    const portal=await (await import('../core/sla-rules.js')).saveSlaRules(req.params.wid,req.params.pid,req.user,req.get('If-Match'),req.body || {});
    const listed=await (await import('../core/sla-rules.js')).listSlaRules(req.params.wid,req.params.pid,req.user);
    res.json({portal,rules:listed.rules});
    return;
  }
  if(action==='testSlaRules'){
    res.json(await (await import('../core/sla-rules.js')).testSlaRules(req.params.wid,req.params.pid,req.user,req.body || {}));
    return;
  }
  res.json({portal:await desk.deskCommand(req.params.wid,req.params.pid,req.user,req.get('If-Match'),req.body || {})});
}));
workspacePortalsRouter.get('/:pid/queue',handle(async(req,res)=>{
  res.json(await desk.agentQueue(req.params.wid,req.params.pid,req.user,req.query));
}));
workspacePortalsRouter.get('/:pid/queue/:ref',handle(async(req,res)=>{
  res.json(await desk.agentThread(req.params.wid,req.params.pid,req.user,req.params.ref));
}));
workspacePortalsRouter.post('/:pid/queue/:ref',handle(async(req,res)=>{
  await desk.agentReply(req.params.wid,req.params.pid,req.user,req.params.ref,req.body || {},req.get('Idempotency-Key'));res.sendStatus(204);
}));
