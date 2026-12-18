import { decorateDocument, metadata } from './document-shell.js';
import express, { type Request, type Response } from 'express';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { hostname, RegistryError } from '../core/validation.js';
import { publicApi } from './public-api.js';
import { portalOrigin, type HostPortal } from '../core/identity.js';
import { readyMarker } from '../core/checks.js';
import { formerAddress, installationOrigin, resolveAddress } from '../core/path-resolution.js';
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
    resolveRequest(req,res).then(proceed => { if(proceed) next(); }).catch(next);
  });
  app.get(['/sitemap.xml','/robots.txt'],(req,res,next)=>{metadata(req.path,res.locals.portal,res).catch(next);});
  // The profile picture endpoint accepts up to 64 KiB before base64 encoding.
  app.put('/api/public/portals/session/avatar', express.json({ limit:'90kb' }));
  app.use('/api/public/portals', express.json({ limit:'72kb' }), publicApi);
  app.get(/^\/portal-assets\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/, (req,res,next) => {
    serveUi(req.path,res).catch(next);
  });
  app.get(['/', '/sign-in','/docs/:slug','/o/:org','/o/:org/requests','/o/:org/requests/:ref','/o/:org/new/:slug','/o/:org/help/:slug'],(req,res,next)=>{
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
    const shell = template.replace(/\/portal-assets\//g, prefix + '/portal-assets/');
    const html=await decorateDocument(shell,res.locals.portal,route);
    if(html===null){res.sendStatus(404);return;}
    if(typeof html==='object'){res.redirect(302,html.redirect);return;}
    res.send(html);
  }else res.send(Buffer.from(await upstream.arrayBuffer()));
}

async function resolveRequest(req:Request,res:Response) {
  if (req.path === '/portals' || req.path.startsWith('/portals/')) {
    return resolvePathRequest(req,res);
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

async function resolvePathRequest(req:Request,res:Response) {
  const origin = installationOrigin();
  const missing = () => { res.sendStatus(404); return false; };
  if (!origin) return missing();
  const installation = new URL(origin);
  if (req.headers.host !== installation.host || req.get('X-Nogy-Edge-Name') !== installation.hostname) return missing();
  const match = /^\/portals\/([a-zA-Z0-9-]{1,80})(\/[a-zA-Z0-9_./-]*)?$/.exec(req.path);
  if (!match || req.path.length > 1024) return missing();
  const key = match[1].toLowerCase(), route = match[2] || '/';
  if (route.includes('//') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(route)) return missing();
  const site = await resolveAddress(key);
  if (!site) {
    const path = ['GET','HEAD'].includes(req.method) && await formerAddress(key,route);
    if(!path) return missing();
    res.set('Referrer-Policy','no-referrer').set('Cache-Control','no-store').redirect(302,path);
    return false;
  }
  const read = req.method === 'GET' || req.method === 'HEAD';
  if (!site.basePath) {
    const allowed = site.type === 'DOCUMENTATION' ? /^\/docs\/[a-z0-9-]+$/ :
      /^\/o\/[a-zA-Z0-9_-]+(?:\/(?:requests(?:\/[a-zA-Z0-9_-]+)?|(?:new|help)\/[a-zA-Z0-9_-]+))?$/;
    if (!read || (route !== '/' && !allowed.test(route))) return missing();
    res.redirect(302,portalOrigin(site)+route);
    return false;
  }
  const query = req.url.slice(req.path.length);
  if (match[1] !== key) {
    if (!read) return missing();
    res.redirect(302,site.basePath+(match[2]||'')+query);
    return false;
  }
  // Route only through the same public handlers that serve dedicated hosts.
  req.url = route + query;
  res.locals.portal = site;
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
