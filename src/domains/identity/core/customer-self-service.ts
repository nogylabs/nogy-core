import bcrypt from 'bcrypt';
import prisma from '../../../platform/persistence/prisma.js';
import { RegistryError, invalid } from '../../portals/core/validation.js';
import { passwordError } from './password-policy.js';

const eligible = {
  globalRole: 'CUSTOMER' as const, lifecycleStatus: 'ACTIVE' as const, emailVerified: true, isAccountEnabled: true,
  directoryAccounts: { none: { isActive: true, directory: { type: { not: 'INTERNAL' as const } } } },
};
function self(contactId: string) {
  return { ...eligible, portalContact: { id: contactId, disabledAt: null, verifiedAt: { not: null } } };
}

export async function customerProfile(contactId: string) {
  const [contact, user, picture] = await Promise.all([
    prisma.portalContact.findUniqueOrThrow({ where: { id: contactId }, select: { linkedUser: { select: { fullName: true } } } }),
    prisma.user.findFirst({ where: self(contactId), select: { password: true } }),
    prisma.storedFileLink.count({ where: { ownerType: 'PORTAL_CONTACT', ownerId: contactId, kind: 'AVATAR', file: { deletedAt: null } } }),
  ]);
  return { fullName: contact.linkedUser?.fullName ?? '', canEditName: !!user, canChangePassword: !!user?.password, hasAvatar: !!picture };
}

export async function changeCustomerName(contactId: string, input: unknown) {
  const fullName = typeof input === 'string' ? input.trim() : '';
  if (!fullName || fullName.length > 120) invalid('Enter a full name of up to 120 characters.');
  const result = await prisma.user.updateMany({ where: self(contactId), data: { fullName } });
  if (result.count !== 1) throw new RegistryError(403, 'This profile is managed elsewhere.');
  return { fullName };
}

export async function changeCustomerPassword(contactId: string, input: Record<string, unknown>) {
  const { currentPassword, newPassword, confirmPassword } = input;
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 512 ||
      typeof newPassword !== 'string' || newPassword !== confirmPassword) invalid('Check your current password and confirmation.');
  const issue = passwordError(newPassword);
  if (issue) invalid(issue);
  if (Buffer.byteLength(newPassword) > 72) invalid('Use a password of at most 72 bytes.');
  const user = await prisma.user.findFirst({ where: self(contactId), select: { id: true, password: true } });
  if (!user?.password) throw new RegistryError(403, 'This password is managed elsewhere.');
  if (!await bcrypt.compare(currentPassword, user.password)) invalid('Current password is incorrect.');
  const password = await bcrypt.hash(newPassword, 10);
  await prisma.$transaction(async tx => {
    const updated = await tx.user.updateMany({ where: { ...self(contactId), id: user.id, password: user.password }, data: { password } });
    if (updated.count !== 1) throw new RegistryError(409, 'Account changed. Sign in again.');
    const now = new Date();
    await tx.passwordToken.updateMany({ where: { userId: user.id, used: false }, data: { used: true, usedAt: now } });
    await tx.helpCentreCustomerSession.updateMany({ where: { contactId, revokedAt: null }, data: { revokedAt: now } });
    await tx.portalSession.updateMany({ where: { grant: { contactId }, revokedAt: null }, data: { revokedAt: now } });
    await tx.helpCentreCustomerChallenge.deleteMany({ where: { contactId } });
  });
}
