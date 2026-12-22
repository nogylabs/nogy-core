import { decorateDocument, metadata } from './document-shell.js';
import express, { type Request, type Response } from 'express';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { hostname, RegistryError } from '../core/validation.js';
import { publicApi } from './public-api.js';
import { helpCentreApi } from './help-centre-api.js';
import { portalOrigin, type HostPortal } from '../core/identity.js';
import { readyMarker } from '../core/checks.js';
import { requestAddress } from '../core/help-centre-address.js';
import { installationOrigin } from '../core/path-resolution.js';
import { centrePortal, helpCentreAvailability, resolveHelpSpace } from '../core/help-centre-resolution.js';
import { resolvePortalHost } from '../core/host-resolution.js';

function errorStatus(err: unknown, res: Response) {
  res.sendStatus(err instanceof RegistryError ? 404 : 503);
}

export function createPublicPortalApp() {
  const app = express();
  app.disable('x-powered-by');
  let active = 0;
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" });
    if (active >= 24) { res.set('Retry-After','1').sendStatus(429); return; }
    active++;
    res.once('close', () => { active--; });
    next();
  });

  app.use((req,res,next) => {
    resolveRequest(req,res).then(proceed => { if (!proceed) return;
      if (res.locals.helpAddress) requestAddress.run(res.locals.helpAddress, next);
      else next(); }).catch(next);
  });
  app.get(['/sitemap.xml','/robots.txt'],(req,res,next)=>{metadata(req.path,res.locals.portal,res).catch(next);});
  app.put(['/api/public/portals/session/avatar','/api/help-centre/session/avatar'], express.json({ limit:'8mb' }));
  app.post('/api/public/portals/orgs/:oid/requests/:ref/attachments', express.json({ limit:'22mb' }));
  app.use('/api/public/portals', express.json({ limit:'72kb' }), publicApi);
  app.use('/api/help-centre', express.json({ limit:'72kb' }), helpCentreApi);
  app.get(/^\/portal-assets\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/, (req,res,next) => {
    serveUi(req.path,res).catch(next);
  });
  app.get(['/', '/sign-in','/docs','/docs/:slug','/support','/support/sign-in','/account','/requests','/new/:slug','/o/:org','/o/:org/requests','/o/:org/requests/:ref','/o/:org/new/:slug','/o/:org/help/:slug','/requests/:ref'],(req,res,next)=>{
    serveUi('/portal-assets/shell.txt',res,req.path).catch(next);
  });
  app.use((_req,res)=>{res.sendStatus(404);});
  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => errorStatus(err, res));
  return app;
}

async function serveUi(path:string,res:Response,route?:string) {
  const origin=process.env.PORTAL_UI_ORIGIN;
  if(!origin){res.sendStatus(503);return;}
  const upstream=await fetch(new URL(path,origin),{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!upstream.ok){res.sendStatus(503);return;}
  res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.type(path.endsWith('.js')?'application/javascript':path.endsWith('.css')?'text/css':'text/html');
  if(route){
    const template=await upstream.text();
    if(!template.includes('id="portal"') || !template.includes('/portal-assets/assets/')){res.sendStatus(503);return;}
    const prefix = res.locals.portal.basePath || '';
    const page = res.locals.portal.helpPrefix === ''
      ? template.replace('<head>', '<head><meta name="nogy-help-root" content="true">')
      : template;
    const shell = page.replace(/\/portal-assets\//g, prefix + '/portal-assets/');
    if (res.locals.helpCentre) {
      res.send(shell.replace('<title>Workspace portal</title>','<title>Help Centre</title>'));
      return;
    }
    const html=await decorateDocument(shell,res.locals.portal,route);
    if(html===null){res.sendStatus(404);return;}
    if(typeof html==='object'){res.redirect(302,html.redirect);return;}
    res.send(html);
  }else res.send(Buffer.from(await upstream.arrayBuffer()));
}

async function resolveRequest(req:Request,res:Response) {
  if (req.path === '/portals' || req.path.startsWith('/portals/')) {
    res.sendStatus(404);
    return false;
  }
  const installation = installationOrigin();
  const staffHost = installation && new URL(installation);
  if (staffHost && req.headers.host === staffHost.host) {
    if (req.get('X-Nogy-Edge-Name') !== staffHost.hostname || !/^\/help(?:\/|$)/.test(req.path)) {
      res.sendStatus(404);
      return false;
    }
    return resolveHelpRequest(req, res, await helpCentreAvailability(), false);
  }
  if (process.env.HELP_CENTRE_CUSTOM_DOMAIN_ENABLED === 'true') {
    const centre = await helpCentreAvailability();
    if (centre?.address?.prefix === '' && req.headers.host === new URL(centre.address.origin).host &&
        req.get('X-Nogy-Edge-Name') === req.headers.host) {
      if (!req.url.startsWith('/') || req.url.startsWith('//')) { res.sendStatus(404); return false; }
      // Internally keep the same route grammar and permissions for both entry points.
      req.url = '/help' + req.url;
      return resolveHelpRequest(req, res, centre, true);
    }
  }
  const host=hostname(req.headers.host);
  if(req.get('X-Nogy-Edge-Name')!==host){res.sendStatus(421);return false;}
  const readiness=req.path==='/.well-known/nogy-ready';
  const portal=await resolvePortalHost(host,readiness?'readiness':'serve');
  if(!portal){res.sendStatus(404);return false;}
  if(readiness){
    if(!portal.challengeHash || !['GET','HEAD'].includes(req.method)) res.sendStatus(404);
    else res.type('text/plain').send(readyMarker(portal.challengeHash));
    return false;
  }
  if(host!==portal.primaryHost){
    if(['GET','HEAD'].includes(req.method) && (req.path==='/' || /^\/docs\/[a-z0-9-]+$/.test(req.path))) res.redirect(308,portalOrigin(portal)+req.path);
    else res.sendStatus(404);
    return false;
  }
  res.locals.portal=portal satisfies HostPortal;
  return true;
}

async function resolveHelpRequest(req:Request,res:Response, snapshot: Awaited<ReturnType<typeof helpCentreAvailability>>, hosted: boolean) {
  const missing = () => { res.sendStatus(404); return false; };
  if (!snapshot?.address || req.path.length > 1024) return missing();
  const { address, settings } = snapshot;
  if (!hosted && address.prefix === '') {
    // Staff login still needs the anonymous Help Centre availability summary.
    if (req.path !== '/help/api/help-centre' || req.method !== 'GET') {
      const page = /^\/help(?:\/(?:account|docs(?:\/[a-z0-9-]+(?:\/(?:articles\/[a-z0-9-]+|sign-in))?)?|support(?:\/[a-z0-9-]+(?:\/(?:sign-in|requests(?:\/[\w-]+)?|new\/[\w-]+|o\/[\w-]+(?:\/(?:requests|new|help)\/[\w-]+)?))?)?))?\/?$/;
      if (!['GET','HEAD'].includes(req.method) || !page.test(req.path)) return missing();
      const target = new URL(address.origin);
      target.pathname = req.path.slice('/help'.length) || '/';
      for (const key of ['desk', 'q', 'page', 'group']) {
        const value = req.query[key];
        if (typeof value === 'string' && value.length <= 240) target.searchParams.set(key, value);
      }
      // An explicit empty fragment stops the browser carrying over old credentials.
      res.redirect(302, target.href + '#');
      return false;
    }
  }
  res.locals.helpAddress = address;
  const query = req.url.slice(req.path.length);
  const read = req.method === 'GET' || req.method === 'HEAD';
  const centre = /^\/help(?:\/(account|docs|support(?:\/sign-in(?:\/sign-in)?)?|portal-assets(?:\/.*)?|api\/help-centre(?:\/.*)?|sitemap\.xml|robots\.txt))?$/.exec(req.path);
  if (req.path === '/help' || req.path === '/help/' || centre) {
    if (req.path === '/help/docs' && !settings.documentationEnabled) return missing();
    if (req.path === '/help/support' && !settings.supportEnabled) return missing();
    if (req.path.startsWith('/help/support/sign-in')) {
      if(!settings?.supportEnabled && !settings?.documentationEnabled)return missing();
    }
    const portal = centrePortal(address);
    let route = req.path === '/help' || req.path === '/help/' ? '/' : req.path.slice('/help'.length) || '/';
    if (route === '/support/sign-in/sign-in') route = '/support/sign-in';
    req.url = route + query;
    res.locals.portal = portal;
    res.locals.helpCentre = !route.startsWith('/docs/') && route !== '/docs' ? route === '/' || route.startsWith('/docs') || route.startsWith('/support') || route.startsWith('/api/help-centre') || route.startsWith('/portal-assets') : true;
    if (route === '/account' || route === '/docs' || route.startsWith('/support') || route === '/') res.locals.helpCentre = true;
    return true;
  }
  const space = /^\/help\/(docs|support)\/([a-zA-Z0-9-]{1,80})(\/[a-zA-Z0-9_./-]*)?$/.exec(req.path);
  if (!space || space[3]?.includes('//') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(space[3] || '')) return missing();
  const directory = space[1] === 'docs' ? 'DOCUMENTATION' : 'SERVICE_DESK';
  const slug = space[2].toLowerCase();
  const resolved = await resolveHelpSpace(directory, slug, snapshot);
  if (!resolved) return missing();
  if ('redirect' in resolved) {
    if (!read) return missing();
    const rest = space[3] || '';
    res.redirect(302, resolved.redirect + rest + query);
    return false;
  }
  if (space[2] !== slug) {
    if (!read) return missing();
    res.redirect(302, resolved.basePath + (space[3] || '') + query);
    return false;
  }
  let route = space[3] || '/';
  if (directory === 'DOCUMENTATION') {
    const article = /^\/articles\/([a-z0-9-]+)$/.exec(route);
    if (article) route = '/docs/' + article[1];
    else if (route !== '/' && route !== '/sign-in' && !route.startsWith('/api/public/portals') && !route.startsWith('/portal-assets') && route !== '/sitemap.xml' && route !== '/robots.txt') return missing();
  } else {
    const request = /^\/requests\/([a-zA-Z0-9_-]+)$/.exec(route);
    if (request) route = '/requests/' + request[1];
    else if (route !== '/' && route !== '/requests' && !/^\/new\/[a-z0-9-]+$/.test(route) && route !== '/sign-in' && !/^\/o\/[a-zA-Z0-9_-]+(?:\/(?:requests(?:\/[a-zA-Z0-9_-]+)?|(?:new|help)\/[a-zA-Z0-9_-]+))?$/.test(route) && !route.startsWith('/api/public/portals') && !route.startsWith('/portal-assets')) return missing();
  }
  req.url = route + query;
  res.locals.portal = resolved;
  return true;
}

export function startPortalIngress() {
  const port = process.env.PORTAL_PUBLIC_PORT;
  if (port) {
    const server = createPublicPortalApp().listen(Number(port), '0.0.0.0');
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    server.maxConnections = 128;
  }
  const socket = process.env.PORTAL_ASK_SOCKET;
  if (!socket) return;
  if (lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(socket);
  const ask = express();
  ask.disable('x-powered-by');
  ask.get('/internal/domains/verify', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const domain = hostname(req.query.domain);
      res.sendStatus(await resolvePortalHost(domain, 'ask') ? 204 : 404);
    } catch (err) { errorStatus(err, res); }
  });
  ask.listen(socket, () => chmodSync(socket, 0o600));
}
