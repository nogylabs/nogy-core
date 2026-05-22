import prisma from '../../../platform/persistence/prisma.js';
import { ensureDefaultMatrixForWorkspace } from '../../../platform/seeding/seeds/workspace-permission-matrix.seed.js';

export type WikiSpaceContext = {
  id: string;
  workspaceId: string;
};

export async function getOrCreateDefaultWikiSpace(workspaceId: string): Promise<WikiSpaceContext> {
  await ensureDefaultMatrixForWorkspace(workspaceId);

  const existing = await prisma.wikiSpace.findFirst({
    where: { workspaceId, isDefault: true, deletedAt: null },
    select: { id: true, workspaceId: true },
  });
  if (existing) return existing;

  const created = await prisma.wikiSpace.create({
    data: {
      workspaceId,
      name: 'Wiki',
      slug: 'wiki',
      isDefault: true,
      isShared: false,
    },
    select: { id: true, workspaceId: true },
  });
  return created;
}

export async function resolveWorkspaceIdForWikiSpace(wikiSpaceId: string): Promise<string | null> {
  const row = await prisma.wikiSpace.findFirst({
    where: { id: wikiSpaceId, deletedAt: null },
    select: { workspaceId: true },
  });
  return row?.workspaceId ?? null;
}
