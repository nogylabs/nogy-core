import prisma from '../persistence/prisma.js';

export type AuthMethod = 'jwt' | 'pat';

export type AuthenticatedUser = {
  userId: string;
  email: string;
  globalRole: string;
  emailVerified: boolean;
  fullName: string | null;
};

const userSelect = {
  id: true,
  email: true,
  globalRole: true,
  emailVerified: true,
  fullName: true,
  isAccountEnabled: true,
} as const;

export async function loadUserForAuth(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: userSelect,
  });
}

export function toReqUser(user: {
  id: string;
  email: string;
  globalRole: string;
  emailVerified: boolean;
  fullName: string | null;
}): AuthenticatedUser {
  return {
    userId: user.id,
    email: user.email,
    globalRole: user.globalRole,
    emailVerified: user.emailVerified,
    fullName: user.fullName,
  };
}

export function attachAuthenticatedUser(
  req: { user?: AuthenticatedUser; authMethod?: AuthMethod },
  user: AuthenticatedUser,
  authMethod: AuthMethod,
) {
  req.user = user;
  req.authMethod = authMethod;
}
