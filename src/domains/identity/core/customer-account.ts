import bcrypt from 'bcrypt';
import prisma from '../../../platform/persistence/prisma.js';
import { smtpDeliveryEnabled } from '../../../platform/email/smtp-env.js';
import { sendActivationEmail, sendPasswordResetEmail } from '../../../platform/email/email.service.js';
import { findUserByEmail } from '../user-email-lookup.js';
import { RegistryError, invalid } from '../../portals/core/validation.js';

const emailOf = (input: unknown) =>
  typeof input === 'string' && input.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.trim())
    ? input.trim().toLowerCase()
    : '';

export function normalizeCustomerEmail(input: unknown) {
  const email = emailOf(input);
  if (!email) invalid('Enter a valid email address');
  return email;
}

export async function lookupCustomerEmail(emailInput: unknown) {
  const email = normalizeCustomerEmail(emailInput);
  const user = await findUserByEmail(email);
  const contact = await prisma.portalContact.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      revision: true,
      disabledAt: true,
      linkedUserId: true,
      memberships: {
        where: { revokedAt: null },
        select: { organizationId: true, organization: { select: { id: true, name: true } } },
      },
    },
  });
  if (!user) return { mode: 'create' as const, email, contact };
  return {
    mode: 'add' as const,
    email,
    user: { id: user.id, email: user.email, fullName: user.fullName, globalRole: user.globalRole, emailVerified: user.emailVerified },
    contact,
    membership: contact?.memberships[0]?.organization || null,
  };
}

async function defaultDirectoryId() {
  const localDir = await prisma.directory.findFirst({ where: { type: 'INTERNAL', isDefault: true }, select: { id: true } });
  if (!localDir) throw new RegistryError(500, 'Default directory not found');
  return localDir.id;
}

async function issueActivation(userId: string, email: string, sendEmail: boolean) {
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { passwordTokenTTLHours: true, smtpEnabled: true },
  });
  const tokenTTLHours = settings?.passwordTokenTTLHours || 48;
  const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);
  await prisma.passwordToken.create({
    data: { userId, token, purpose: 'ACCOUNT_ACTIVATION', expiresAt, used: false },
  });
  if (sendEmail && smtpDeliveryEnabled(settings?.smtpEnabled)) {
    await sendActivationEmail(email, token, tokenTTLHours);
  }
  return { token, emailed: Boolean(sendEmail && smtpDeliveryEnabled(settings?.smtpEnabled)) };
}

export async function ensurePendingCustomer(emailInput: unknown, fullNameInput?: unknown) {
  const email = normalizeCustomerEmail(emailInput);
  const existing = await findUserByEmail(email);
  if (existing) return existing;
  const timezoneSettings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  const fullName =
    typeof fullNameInput === 'string' && fullNameInput.trim()
      ? fullNameInput.trim().slice(0, 120)
      : email.split('@')[0];
  const user = await prisma.user.create({
    data: {
      email,
      fullName,
      timezone: timezoneSettings?.defaultTimezone || 'UTC',
      password: null,
      emailVerified: false,
      globalRole: 'CUSTOMER',
      origin: 'ADMIN_CREATED',
      lifecycleStatus: 'ACTIVE',
    },
  });
  await prisma.userDirectoryAccount.create({
    data: { userId: user.id, directoryId: await defaultDirectoryId(), username: email, isActive: true },
  });
  return user;
}

export async function createCustomerAccount(input: {
  email: unknown;
  fullName: unknown;
  sendInvitation: boolean;
}) {
  const email = normalizeCustomerEmail(input.email);
  if (await findUserByEmail(email)) throw new RegistryError(409, 'An account already exists for this email');
  const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
  if (!fullName) invalid('Enter a full name');
  const user = await ensurePendingCustomer(email, fullName);
  await issueActivation(user.id, email, input.sendInvitation);
  const contact = await prisma.portalContact.upsert({
    where: { email },
    create: { email, linkedUserId: user.id },
    update: { linkedUserId: user.id },
  });
  return { user, contact };
}

export async function resendCustomerInvitation(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.email || user.globalRole !== 'CUSTOMER') throw new RegistryError(403, 'Invitation resend is limited to customer accounts');
  if (user.emailVerified && user.password) throw new RegistryError(409, 'This customer has already activated the account');
  await prisma.passwordToken.updateMany({
    where: { userId, purpose: 'ACCOUNT_ACTIVATION', used: false },
    data: { used: true, usedAt: new Date() },
  });
  await issueActivation(user.id, user.email, true);
}

export async function sendCustomerPasswordReset(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.email || user.globalRole !== 'CUSTOMER') throw new RegistryError(403, 'Password reset is limited to customer accounts');
  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { passwordTokenTTLHours: true, smtpEnabled: true },
  });
  if (!smtpDeliveryEnabled(settings?.smtpEnabled)) throw new RegistryError(400, 'SMTP is not configured');
  const tokenTTLHours = settings?.passwordTokenTTLHours || 48;
  const token = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);
  await prisma.passwordToken.updateMany({
    where: { userId, purpose: 'PASSWORD_RESET', used: false },
    data: { used: true, usedAt: new Date() },
  });
  await prisma.passwordToken.create({
    data: { userId, token, purpose: 'PASSWORD_RESET', expiresAt, used: false },
  });
  await sendPasswordResetEmail(user.email, token, tokenTTLHours);
}

export async function setCustomerPassword(userId: string, password: unknown) {
  if (typeof password !== 'string' || password.length < 8) invalid('Enter a password of at least 8 characters');
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.globalRole !== 'CUSTOMER') throw new RegistryError(403, 'Password changes are limited to customer accounts');
  await prisma.user.update({
    where: { id: userId },
    data: { password: await bcrypt.hash(password, 10), emailVerified: true },
  });
}
