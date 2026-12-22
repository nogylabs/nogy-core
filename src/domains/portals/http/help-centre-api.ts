import { requestAddress } from '../core/help-centre-address.js';
import { changeCustomerName, changeCustomerPassword, customerProfile } from '../../identity/core/customer-self-service.js';
import { avatar, replaceAvatar } from '../core/customer-avatar.js';
import { registerAccount, recoverAccount, activateAccount, resetAccount } from '../../identity/http/auth-registration.routes.js';
import { Router, type Request, type Response } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError } from '../core/validation.js';
import { throttle } from '../core/identity.js';
import {
  consumeStaffExchange,
  endHelpSession,
  exchangeHelpToken,
  helpCentreHost,
  helpCentreSession,
  passwordHelpSession,
  requireHelpOrigin,
  startHelpSignIn,
} from '../core/help-centre-session.js';
import {
  listAuthorisedDesks,
  listPublicDocumentation,
  publicHelpCentre,
  publicHelpLogo,
  searchPublicDocumentation,
} from '../core/help-centre-discovery.js';
import { createHelpReturn, consumeHelpReturn } from '../core/return-state.js';

export const helpCentreApi = Router();
const run = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: (err?: unknown) => void) => {
  fn(req, res).catch(next);
};

async function registrationEnabled() {
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { customerSelfRegistrationEnabled: true, smtpEnabled: true },
  });
  return Boolean(settings?.smtpEnabled && settings.customerSelfRegistrationEnabled);
}

helpCentreApi.get('/', run(async (_req, res) => res.json(await publicHelpCentre())));
helpCentreApi.get('/logo', run(async (_req, res) => {
  res.set('Cache-Control', 'no-store').type('image/png').send(await publicHelpLogo());
}));
helpCentreApi.get('/docs', run(async (_req, res) => res.json(await listPublicDocumentation(_req))));
helpCentreApi.get('/docs/search', run(async (req, res) => res.json(await searchPublicDocumentation(req.query.q, req.query.cursor, req))));
helpCentreApi.get('/support', run(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await listAuthorisedDesks(req));
}));
helpCentreApi.get('/session', run(async (req, res) => {
  const customer = await helpCentreSession(req);
  res.set('Cache-Control','private, no-store').json({ email: customer.email, csrf: customer.csrf, ...await customerProfile(customer.contactId) });
}));
helpCentreApi.patch('/session/profile', run(async (req,res) => {
  const customer = await helpCentreSession(req,true);
  res.json(await changeCustomerName(customer.contactId,req.body?.fullName));
}));
helpCentreApi.post('/session/change-password', run(async (req,res) => {
  const customer = await helpCentreSession(req,true);
  throttle('help-change-password/' + customer.contactId, 8);
  await changeCustomerPassword(customer.contactId,req.body || {});
  res.sendStatus(204);
}));
helpCentreApi.get('/session/avatar',run(async (req,res) => {
  const customer = await helpCentreSession(req);
  res.set('Cache-Control','private, no-store').type('image/png').send(await avatar(customer.contactId));
}));
for (const method of ['put','delete'] as const) helpCentreApi[method]('/session/avatar',run(async (req,res) => {
  const customer = await helpCentreSession(req,true);
  await replaceAvatar(customer.contactId,req.body?.image,method === 'delete');
  res.sendStatus(204);
}));
helpCentreApi.post('/session/password', run(async (req, res) => {
  throttle('help-password/' + (req.socket.remoteAddress || ''), 100);
  await passwordHelpSession(req, res);
  res.sendStatus(204);
}));
helpCentreApi.post('/session/start', run(async (req, res) => {
  requireHelpOrigin(req);
  throttle('help-start/' + (req.socket.remoteAddress || ''), 50);
  await startHelpSignIn(req.body?.email,req.body?.state);
  res.sendStatus(202);
}));
helpCentreApi.post('/session/exchange', run(async (req, res) => {
  throttle('help-exchange/' + (req.socket.remoteAddress || ''), 60);
  await exchangeHelpToken(req, res);
  res.sendStatus(204);
}));
helpCentreApi.post('/session/staff-exchange', run(async (req, res) => {
  throttle('help-staff/' + (req.socket.remoteAddress || ''), 40);
  await consumeStaffExchange(req, res);
  res.sendStatus(204);
}));
helpCentreApi.post('/session/return-state', run(async (req, res) => {
  requireHelpOrigin(req);
  const target = req.body?.destination;
  const destination = requestAddress.getStore()?.prefix === '' && typeof target === 'string' ? '/help' + target : target;
  res.json({ state: await createHelpReturn(req, res, req.body?.email, destination) });
}));
helpCentreApi.post('/session/return-state/consume', run(async (req, res) => {
  const customer = await helpCentreSession(req, true);
  const path = await consumeHelpReturn(req, customer, req.body?.state);
  res.json({ path: requestAddress.getStore()?.prefix === '' ? path.slice('/help'.length) || '/' : path });
}));
for (const [path, handler] of Object.entries({
  register: registerAccount,
  'forgot-password': recoverAccount,
  activate: activateAccount,
  'reset-password': resetAccount,
})) {
  helpCentreApi.post('/session/' + path, run(async (req, res) => {
    requireHelpOrigin(req);
    throttle('help-' + path + '/' + req.socket.remoteAddress, 50);
    if (!req.body || Object.values(req.body).some((value) => typeof value !== 'string')) throw new RegistryError(400, 'Invalid details');
    const origin = helpCentreHost();
    if (!origin) throw new RegistryError(503, 'Help Centre unavailable');
    return handler(req, res, origin + (requestAddress.getStore()?.prefix ?? '/help') + '/support/sign-in');
  }));
}
helpCentreApi.get('/info', run(async (_req, res) => {
  const centre = await publicHelpCentre();
  res.json({ canRegister: centre.supportEnabled && await registrationEnabled(), ...centre });
}));
helpCentreApi.delete('/session', run(async (req, res) => {
  await endHelpSession(req, res);
}));
helpCentreApi.use((err: unknown, _req: Request, res: Response, _next: import('express').NextFunction) => {
  if (err instanceof RegistryError) res.status(err.status).json({ error: err.message });
  else res.status(503).json({ error: 'Help Centre unavailable' });
});
