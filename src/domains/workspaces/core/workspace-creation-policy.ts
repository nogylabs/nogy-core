import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';

export type WorkspaceCreationPolicy = {
  canCreate: boolean;
  allowedTypes: string[];
};

/** NG-775 — OPS / BIZ_DEV / MARKETING selectable like DEVELOPMENT (admins). */
const ADMIN_ALLOWED_TYPES = [
  'PORTFOLIO',
  'DEVELOPMENT',
  'CUSTOM',
  'OPS',
  'SERVICE_DESK',
  'DOCUMENTATION',
  'BIZ_DEV',
  'MARKETING',
] as const;
const USER_ALLOWED_TYPES = ['DEVELOPMENT'] as const;

/** NG-775-P5.a — types allowed when creating a child under a Portfolio (never Portfolio itself). */
export const PORTFOLIO_CHILD_CREATE_TYPES = [
  'DEVELOPMENT',
  'CUSTOM',
  'OPS',
  'SERVICE_DESK',
  'DOCUMENTATION',
  'BIZ_DEV',
  'MARKETING',
] as const;

export function portfolioChildCreateAllowedTypes(): string[] {
  return [...PORTFOLIO_CHILD_CREATE_TYPES];
}

export async function resolveWorkspaceCreationPolicy(
  globalRole: string | undefined
): Promise<WorkspaceCreationPolicy> {
  if (isAdminOrSystemAdmin(globalRole)) {
    return { canCreate: true, allowedTypes: [...ADMIN_ALLOWED_TYPES] };
  }

  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { allowLoggedInUserDevelopmentWorkspaceCreate: true },
  });

  const enabled = settings?.allowLoggedInUserDevelopmentWorkspaceCreate ?? true;
  if (!enabled) {
    return { canCreate: false, allowedTypes: [] };
  }

  return { canCreate: true, allowedTypes: [...USER_ALLOWED_TYPES] };
}

export function assertWorkspaceTypeAllowed(
  policy: WorkspaceCreationPolicy,
  type: string | undefined
): string | null {
  if (!policy.canCreate) {
    return 'You are not allowed to create workspaces';
  }

  const workspaceType = type || 'DEVELOPMENT';
  if (!policy.allowedTypes.includes(workspaceType)) {
    return `Workspace type "${workspaceType}" is not allowed`;
  }

  return null;
}
