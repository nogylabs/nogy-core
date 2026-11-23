import prisma from '../../../platform/persistence/prisma.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { findSchemeTypeKeyOverlap } from './workspace-scheme-type-overlap.js';

export type LinkableChildCandidate = {
  id: string;
  name: string;
  slug: string;
  type: string;
  selectable: boolean;
  reason: string | null;
};

/**
 * NG-775-P5.a — orphan non-portfolio workspaces that may be linked under a portfolio.
 * Overlap with portfolio activity-type scheme → selectable:false + reason (still listed).
 */
export async function listLinkableChildCandidates(
  portfolioId: string,
  userId: string,
  globalRole: string | undefined,
): Promise<LinkableChildCandidate[]> {
  const orphans = await prisma.workspace.findMany({
    where: {
      parentId: null,
      type: { not: 'PORTFOLIO' },
      lifecycleStatus: 'ACTIVE',
      id: { not: portfolioId },
    },
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
      ownerUserId: true,
      memberships: {
        where: { userId, role: 'MANAGER' },
        select: { userId: true },
        take: 1,
      },
    },
    orderBy: { name: 'asc' },
  });

  const admin = isAdminOrSystemAdmin(globalRole);
  const visible = orphans.filter((w) => {
    if (admin) return true;
    if (w.ownerUserId === userId) return true;
    return w.memberships.length > 0;
  });

  const out: LinkableChildCandidate[] = [];
  for (const w of visible) {
    const overlap = await findSchemeTypeKeyOverlap(w.id, portfolioId);
    if (overlap.length > 0) {
      out.push({
        id: w.id,
        name: w.name,
        slug: w.slug,
        type: w.type,
        selectable: false,
        reason: `Activity type scheme overlaps with this portfolio (${overlap.join(', ')}). Choose a workspace whose types do not collide, or change schemes first.`,
      });
      continue;
    }
    out.push({
      id: w.id,
      name: w.name,
      slug: w.slug,
      type: w.type,
      selectable: true,
      reason: null,
    });
  }
  return out;
}
