import type { WorkspaceType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { getEffectiveWorkspaceRole } from '../../../platform/authz/workspace-authz.service.js';

export type ParentCandidateDto = {
  id: string;
  name: string;
  slug: string;
  type: WorkspaceType;
};

/** NG-606 — PORTFOLIO parents for DEVELOPMENT create (admins: all portfolios; others: Owner|Manager). */
export async function listDevelopmentParentCandidates(
  userId: string,
  globalRole: string | undefined
): Promise<ParentCandidateDto[]> {
  const rows = await prisma.workspace.findMany({
    where: { type: 'PORTFOLIO', lifecycleStatus: 'ACTIVE' },
    select: { id: true, name: true, slug: true, type: true, ownerUserId: true },
    orderBy: { name: 'asc' },
  });

  if (isAdminOrSystemAdmin(globalRole)) {
    return rows.map(({ id, name, slug, type }) => ({ id, name, slug, type }));
  }

  const out: ParentCandidateDto[] = [];
  for (const row of rows) {
    if (row.ownerUserId === userId) {
      out.push({ id: row.id, name: row.name, slug: row.slug, type: row.type });
      continue;
    }
    const effective = await getEffectiveWorkspaceRole(userId, globalRole, row.id);
    if (effective === 'WORKSPACE_OWNER' || effective === 'WORKSPACE_MANAGER') {
      out.push({ id: row.id, name: row.name, slug: row.slug, type: row.type });
    }
  }
  return out;
}
