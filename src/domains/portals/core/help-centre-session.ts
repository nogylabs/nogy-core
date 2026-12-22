import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError } from './validation.js';
import { requestAddress } from './help-centre-address.js';
import { helpCentreAvailability } from './help-centre-resolution.js';
import { installationOrigin } from './path-resolution.js';
import type { HostPortal } from './identity.js';

const minute = 60000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const activeContact = { disabledAt: null, OR: [{ linkedUserId: null }, { linkedUser: { isAccountEnabled: true, emailVerified: true, lifecycleStatus: 'ACTIVE' as const } }] };

export function helpCentreHost() {
  return requestAddress.getStore()?.origin ?? installationOrigin();
}

export function helpCentreCookie() {
  const hosted = requestAddress.getStore()?.prefix === '';
  return { name: hosted ? '__Host-nogy-help' : '__Secure-nogy-help', options: { secure: true, httpOnly: true, path: hosted ? '/' : '/help', sameSite: 'lax' as const } };
}

const rawCookie = (req: Request) => {
  const { name } = helpCentreCookie();
  return (req.headers.cookie || '').split(';').map((value) => value.trim()).find((value) => value.startsWith(name + '='))?.slice(name.length + 1) || '';
};

const csrfFor = (raw: string) => createHmac('sha256', raw).update('portal-csrf-v1').digest('base64url');

export function requireHelpOrigin(req: Request) {
  const origin = helpCentreHost();
  if (!origin || req.get('origin') !== origin) throw new RegistryError(403, 'Origin not allowed');
}

async function issueSession(res: Response, contactId: string, host: string) {
  const raw = random();
  const now = new Date();
  await prisma.helpCentreCustomerSession.deleteMany({ where: { contactId, host } });
  await prisma.helpCentreCustomerSession.create({
    data: { hash: digest(raw), contactId, host, idleUntil: new Date(+now + 30 * minute), expiresAt: new Date(+now + 480 * minute) },
  });
  const { name, options } = helpCentreCookie();
  res.cookie(name, raw, { ...options, maxAge: 480 * minute });
}

export async function helpCentreSession(req: Request, write = false) {
  const host = helpCentreHost();
  const raw = rawCookie(req);
  const now = new Date();
  if (!host || raw.length !== 43) throw new RegistryError(401, 'Sign in to continue');
  const row = await prisma.helpCentreCustomerSession.findFirst({
    where: { hash: digest(raw), host, revokedAt: null, idleUntil: { gt: now }, expiresAt: { gt: now }, contact: { ...activeContact, verifiedAt: { not: null } } },
    include: { contact: true },
  });
  if (!row) throw new RegistryError(401, 'Sign in to continue');
  const csrf = csrfFor(raw);
  if (write) {
    requireHelpOrigin(req);
    if (req.get('X-Portal-CSRF') !== csrf) throw new RegistryError(403, 'Refresh your session');
  }
  if (+row.idleUntil < +now + 29 * minute && +row.idleUntil < +row.expiresAt) {
    await prisma.helpCentreCustomerSession.updateMany({
      where: { hash: row.hash, revokedAt: null, idleUntil: row.idleUntil },
      data: { idleUntil: new Date(Math.min(+row.expiresAt, +now + 30 * minute)) },
    });
  }
  return { contactId: row.contactId, email: row.contact.email, csrf, hash: row.hash };
}

export async function helpSessionForPortal(req: Request, portal: HostPortal, write = false) {
  const customer = await helpCentreSession(req, write);
  if (portal.type === 'DOCUMENTATION') {
    const { entitledServiceDesk } = await import('./customer-entitlements.js');
    if (!await entitledServiceDesk(customer.contactId, portal.id, 'DOCUMENTATION')) throw new RegistryError(404, 'This page is unavailable.');
    return { ...customer, grantId: '', chartView: 'COUNTS', emailNotifications: false };
  }
  const { requireDeskEntitlement, preferenceGrant } = await import('./customer-entitlements.js');
  await requireDeskEntitlement(customer.contactId, portal.id);
  const grant = await preferenceGrant(customer.contactId, portal.id);
  return { ...customer, grantId: grant.id, chartView: grant.chartView, emailNotifications: grant.emailNotifications };
}

export async function startHelpSignIn(emailInput: unknown, state?:unknown) {
  if (!process.env.PORTAL_MAIL_HOST || !process.env.PORTAL_MAIL_KEY_FILE) throw new RegistryError(503, 'Portal mail is unavailable');
  const host = helpCentreHost();
  if (!host) throw new RegistryError(503, 'Help Centre unavailable');
  const email = typeof emailInput === 'string' && emailInput.length <= 254 ? emailInput.trim().toLowerCase() : '';
  if (!email) return;
  const contact = await prisma.portalContact.findFirst({
    where: { email, ...activeContact, verifiedAt: { not: null } },
  });
  if (!contact) return;
  const token = random();
  const now = new Date();
  const { sealPortalMail } = await import('./identity.js');
  const data = {
    hash: digest(token),
    host,
    expiresAt: new Date(+now + 10 * minute),
    usedAt: null,
    mailCipher: sealPortalMail(host + (requestAddress.getStore()?.prefix ?? '/help') + '/support/sign-in#' + token + (typeof state==='string' && /^[a-zA-Z0-9_-]{43}$/.test(state)?'.'+state:'')),
    attempts: 0,
    sendAfter: now,
  };
  await prisma.helpCentreCustomerChallenge.upsert({ where: { contactId: contact.id }, create: { contactId: contact.id, ...data }, update: data });
}

export async function deliverHelpSignIns() {
  if (!process.env.PORTAL_MAIL_HOST || !process.env.PORTAL_MAIL_KEY_FILE) return;
  const host = (await helpCentreAvailability())?.address?.origin;
  if (!host) return;
  const now = new Date();
  const rows = await prisma.helpCentreCustomerChallenge.findMany({
    where: { usedAt: null, expiresAt: { gt: now }, mailCipher: { not: null }, sendAfter: { lte: now }, host, contact: activeContact },
    include: { contact: true },
    orderBy: { sendAfter: 'asc' },
    take: 5,
  });
  const nodemailer = (await import('nodemailer')).default;
  const { openPortalMail } = await import('./identity.js');
  for (const row of rows) {
    if (!row.mailCipher) continue;
    const won = await prisma.helpCentreCustomerChallenge.updateMany({ where: { id: row.id, hash: row.hash, sendAfter: row.sendAfter, usedAt: null }, data: { sendAfter: new Date(+now + minute), attempts: { increment: 1 } } });
    if (!won.count) continue;
    const mail = nodemailer.createTransport({ host: process.env.PORTAL_MAIL_HOST, port: Number(process.env.PORTAL_MAIL_PORT || 1025), connectionTimeout: 4000, socketTimeout: 5000 });
    await mail.sendMail({
      from: 'NoGy Portal <portal@nogy.local>',
      to: row.contact.email,
      subject: 'Your Help Centre sign-in link',
      text: 'Open this link in the browser where you want to sign in. It expires in ten minutes.\n\n' + openPortalMail(row.mailCipher),
    });
    await prisma.helpCentreCustomerChallenge.updateMany({ where: { id: row.id, hash: row.hash }, data: { mailCipher: null } });
  }
}

export async function exchangeHelpToken(req: Request, res: Response) {
  requireHelpOrigin(req);
  const host = helpCentreHost();
  const token = req.body?.token;
  if (!host || typeof token !== 'string' || token.length !== 43) throw new RegistryError(401, 'Link unavailable or expired');
  const now = new Date();
  const challenge = await prisma.helpCentreCustomerChallenge.findFirst({ where: { hash: digest(token), host, usedAt: null, expiresAt: { gt: now }, contact: activeContact } });
  if (!challenge) throw new RegistryError(401, 'Link unavailable or expired');
  const used = await prisma.helpCentreCustomerChallenge.updateMany({ where: { id: challenge.id, usedAt: null }, data: { usedAt: now, mailCipher: null } });
  if (!used.count) throw new RegistryError(401, 'Link unavailable or expired');
  await prisma.portalContact.update({ where: { id: challenge.contactId }, data: { verifiedAt: now } });
  await issueSession(res, challenge.contactId, host);
}

export async function passwordHelpSession(req: Request, res: Response) {
  requireHelpOrigin(req);
  const host = helpCentreHost();
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body?.password;
  const deny = () => new RegistryError(401, 'Check your email and password and confirm that your account is active.');
  if (!host || !email || typeof password !== 'string' || !password || password.length > 512) throw deny();
  const bcrypt = (await import('bcrypt')).default;
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, directoryAccounts: { some: { isActive: true, directory: { type: 'INTERNAL', isActive: true } } } },
    select: { id: true, password: true },
  });
  const valid = await bcrypt.compare(password, user?.password || '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy');
  if (!valid || !user?.password) throw deny();
  const current = await prisma.user.findFirst({
    where: { id: user.id, password: user.password, email: { equals: email, mode: 'insensitive' }, lifecycleStatus: 'ACTIVE', emailVerified: true, isAccountEnabled: true },
    select: { globalRole: true },
  });
  if (!current || current.globalRole !== 'CUSTOMER') throw deny();
  const now = new Date();
  let contact = await prisma.portalContact.findUnique({ where: { email } });
  if (contact?.disabledAt || (contact?.linkedUserId && contact.linkedUserId !== user.id)) throw deny();
  contact = await prisma.portalContact.upsert({ where: { email }, create: { email, verifiedAt: now, linkedUserId: user.id }, update: { verifiedAt: now, linkedUserId: user.id } });
  await issueSession(res, contact.id, host);
}

export async function createStaffExchange(userId: string) {
  if ((await helpCentreAvailability())?.address?.prefix === '') throw new RegistryError(403, 'Use customer sign-in');
  const host = helpCentreHost();
  if (!host) throw new RegistryError(503, 'Help Centre unavailable');
  const user = await prisma.user.findFirst({
    where: { id: userId, lifecycleStatus: 'ACTIVE', emailVerified: true, isAccountEnabled: true, globalRole: { not: 'CUSTOMER' } },
    select: { id: true, email: true },
  });
  if (!user?.email) throw new RegistryError(403, 'Staff session required');
  const email = user.email.toLowerCase();
  const now = new Date();
  let contact = await prisma.portalContact.findUnique({ where: { email } });
  if (contact?.disabledAt || (contact?.linkedUserId && contact.linkedUserId !== user.id)) throw new RegistryError(403, 'Support access is unavailable');
  contact = await prisma.portalContact.upsert({
    where: { email },
    create: { email, verifiedAt: now, linkedUserId: user.id },
    update: { verifiedAt: contact?.verifiedAt || now, linkedUserId: user.id },
  });
  const code = random();
  await prisma.helpCentreStaffExchange.deleteMany({ where: { expiresAt: { lte: now } } });
  await prisma.helpCentreStaffExchange.create({ data: { hash: digest(code), userId: user.id, contactId: contact.id, host, expiresAt: new Date(+now + 2 * minute) } });
  return code;
}

export async function consumeStaffExchange(req: Request, res: Response) {
  if (requestAddress.getStore()?.prefix === '') throw new RegistryError(403, 'Use customer sign-in');
  requireHelpOrigin(req);
  const host = helpCentreHost();
  const code = req.body?.code;
  if (!host || typeof code !== 'string' || code.length !== 43) throw new RegistryError(401, 'Sign-in link unavailable');
  const now = new Date();
  const row = await prisma.helpCentreStaffExchange.findFirst({ where: { hash: digest(code), host, usedAt: null, expiresAt: { gt: now } } });
  if (!row) throw new RegistryError(401, 'Sign-in link unavailable');
  const used = await prisma.helpCentreStaffExchange.updateMany({ where: { hash: row.hash, usedAt: null }, data: { usedAt: now } });
  if (!used.count) throw new RegistryError(401, 'Sign-in link unavailable');
  await issueSession(res, row.contactId, host);
}

export async function endHelpSession(req: Request, res: Response) {
  const customer = await helpCentreSession(req, true);
  await prisma.helpCentreCustomerSession.deleteMany({ where: { hash: customer.hash } });
  const { name, options } = helpCentreCookie();
  res.clearCookie(name, options).sendStatus(204);
}
