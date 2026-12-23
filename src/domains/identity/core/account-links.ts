import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { smtpDeliveryEnabled } from '../../../platform/email/smtp-env.js';
import { getFrontendBaseUrl } from '../../../platform/email/frontend-url.js';
import { sendActivationEmail } from '../../../platform/email/email.service.js';

export function newAccountToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function invitationSettings(db = prisma) {
  const settings = await db.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { passwordTokenTTLHours: true, smtpEnabled: true },
  });
  return {
    hours: settings?.passwordTokenTTLHours || 48,
    delivery: smtpDeliveryEnabled(settings?.smtpEnabled),
  };
}

export async function issueActivation(userId: string, email: string, sendEmail: boolean, db = prisma) {
  const { hours, delivery } = await invitationSettings(db);
  const token = newAccountToken();
  await db.passwordToken.create({
    data: { userId, token, purpose: 'ACCOUNT_ACTIVATION', expiresAt: new Date(Date.now() + hours * 3600000) },
    select: { id: true },
  });
  if (!delivery || !sendEmail) return 'User created successfully';
  const sent = await sendActivationEmail(email, token, hours);
  return sent
    ? 'User created successfully. Activation email sent.'
    : 'User created successfully, but activation email failed to send. Retry from Manage Users.';
}

// Only invitations for unactivated local accounts. Self-registration and
// password recovery must never be exposed through the admin copy action.
const pendingInvite = {
  origin: { in: ['ADMIN_CREATED', 'INVITED'] },
  lifecycleStatus: 'ACTIVE',
  isAccountEnabled: true,
  password: null,
  emailVerified: false,
} satisfies Prisma.UserWhereInput;

function eligibleAccounts(delivery: boolean): Prisma.UserWhereInput {
  if (!delivery) return pendingInvite;
  // Users who registered themselves can receive a replacement by email only.
  return { OR: [pendingInvite, {
    origin: 'SELF_REGISTERED', lifecycleStatus: 'ACTIVE', isAccountEnabled: true, emailVerified: false,
  }] };
}

function liveInvitation(now: Date) {
  return { purpose: 'ACCOUNT_ACTIVATION', used: false, expiresAt: { gt: now } } as const;
}

export async function invitationActions(delivery: boolean) {
  const users = await prisma.user.findMany({
    where: eligibleAccounts(delivery),
    select: { id: true, tokens: { where: liveInvitation(new Date()), take: 1, select: { id: true } } },
  });
  return new Map(users.map(({ id, tokens }) => [id, delivery ? 'resend' : tokens.length ? 'copy' : 'renew']));
}

export async function manageInvitation(id: string, action: unknown, db = prisma) {
  const { delivery, hours } = await invitationSettings(db);
  if (action !== 'copy' && action !== 'renew' && action !== 'resend') return null;
  if (delivery !== (action === 'resend')) return null;

  const result = await db.$transaction(async (tx) => {
    const user = await tx.user.findFirst({
      where: { ...eligibleAccounts(delivery), id },
      select: { email: true },
    });
    if (!user?.email) return null;
    const now = new Date();
    if (action !== 'resend') {
      const current = await tx.passwordToken.findFirst({
        where: { ...liveInvitation(now), userId: id },
        orderBy: { createdAt: 'desc' },
        select: { token: true },
      });
      if (action === 'copy') return current && { email: user.email, token: current.token };
      if (current) return null;
    }
    await tx.passwordToken.updateMany({
      where: { userId: id, purpose: 'ACCOUNT_ACTIVATION', used: false },
      data: { used: true, usedAt: now },
    });
    const token = newAccountToken();
    await tx.passwordToken.create({
      data: { userId: id, token, purpose: 'ACCOUNT_ACTIVATION', expiresAt: new Date(now.getTime() + hours * 3600000) },
      select: { id: true },
    });
    return { email: user.email, token };
  }, { isolationLevel: 'Serializable' });
  if (!result) return null;
  if (action === 'resend') {
    return { sent: await sendActivationEmail(result.email, result.token, hours) };
  }
  return { link: getFrontendBaseUrl() + '/activate/' + encodeURIComponent(result.token) };
}
