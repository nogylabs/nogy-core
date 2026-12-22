import { activityDetailPath } from '../../platform/routing/canonical-path.js';
import prisma from '../../platform/persistence/prisma.js';

const MAX_INDIRECT = 50;

export async function calculateImpactCounts(
  activityId: string,
  readableWorkspaceIds: Set<string>,
): Promise<{ directCount: number; indirectCount: number }> {
  const directRows = await prisma.entityRelationship.findMany({
    where: {
      sourceType: 'ACTIVITY',
      sourceId: activityId,
      relationshipType: 'BLOCKS',
      targetType: 'ACTIVITY',
    },
    select: { targetId: true },
  });

  const directIds = new Set<string>();
  for (const row of directRows) {
    const target = await prisma.activity.findUnique({
      where: { id: row.targetId },
      select: { id: true, workspaceId: true, archivedAt: true },
    });
    if (!target || target.archivedAt) continue;
    if (!readableWorkspaceIds.has(target.workspaceId)) continue;
    directIds.add(target.id);
  }

  const visited = new Set<string>([activityId]);
  const queue = [...directIds];
  const indirectIds = new Set<string>();

  while (queue.length > 0 && indirectIds.size < MAX_INDIRECT) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);

    const nextRows = await prisma.entityRelationship.findMany({
      where: {
        sourceType: 'ACTIVITY',
        sourceId: current,
        relationshipType: 'BLOCKS',
        targetType: 'ACTIVITY',
      },
      select: { targetId: true },
    });

    for (const row of nextRows) {
      if (directIds.has(row.targetId)) continue;
      const target = await prisma.activity.findUnique({
        where: { id: row.targetId },
        select: { id: true, workspaceId: true, archivedAt: true },
      });
      if (!target || target.archivedAt) continue;
      if (!readableWorkspaceIds.has(target.workspaceId)) continue;
      if (!visited.has(row.targetId) && !indirectIds.has(row.targetId)) {
        indirectIds.add(row.targetId);
        queue.push(row.targetId);
      }
    }
  }

  return { directCount: directIds.size, indirectCount: indirectIds.size };
}

export async function listImpactActivities(args: {
  activityId: string;
  userId: string;
  globalRole: string | undefined;
}): Promise<{
  direct: Array<{ id: string; canonicalPath: string; key: string; title: string; workspaceName: string }>;
  indirect: Array<{ id: string; canonicalPath: string; key: string; title: string; workspaceName: string }>;
}> {
  const { listDiscoverableWorkspaceIds } = await import('../../platform/authz/workspace-authz.service.js');
  const readable = new Set(await listDiscoverableWorkspaceIds(args.userId, args.globalRole));

  const directRows = await prisma.entityRelationship.findMany({
    where: {
      sourceType: 'ACTIVITY',
      sourceId: args.activityId,
      relationshipType: 'BLOCKS',
      targetType: 'ACTIVITY',
    },
  });

  const direct: Array<{ id: string; canonicalPath: string; key: string; title: string; workspaceName: string }> = [];
  const directIdSet = new Set<string>();

  for (const row of directRows) {
    const act = await prisma.activity.findUnique({
      where: { id: row.targetId },
      select: {
        id: true,
        key: true,
        summary: true,
        archivedAt: true,
        workspace: { select: { name: true, slug: true, id: true } },
      },
    });
    if (!act || act.archivedAt || !readable.has(act.workspace.id)) continue;
    directIdSet.add(act.id);
    direct.push({
      id: act.id,
      canonicalPath: activityDetailPath(act.workspace.slug, act.key),
      key: act.key,
      title: act.summary,
      workspaceName: act.workspace.name,
    });
  }

  const visited = new Set<string>([args.activityId]);
  const queue = [...directIdSet];
  const indirect: Array<{ id: string; canonicalPath: string; key: string; title: string; workspaceName: string }> = [];

  while (queue.length > 0 && indirect.length < MAX_INDIRECT) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);

    const nextRows = await prisma.entityRelationship.findMany({
      where: {
        sourceType: 'ACTIVITY',
        sourceId: current,
        relationshipType: 'BLOCKS',
        targetType: 'ACTIVITY',
      },
    });

    for (const row of nextRows) {
      if (directIdSet.has(row.targetId) || visited.has(row.targetId)) continue;
      const act = await prisma.activity.findUnique({
        where: { id: row.targetId },
        select: {
          id: true,
          key: true,
          summary: true,
          archivedAt: true,
          workspace: { select: { name: true, slug: true, id: true } },
        },
      });
      if (!act || act.archivedAt || !readable.has(act.workspace.id)) continue;
      indirect.push({
        id: act.id,
        canonicalPath: activityDetailPath(act.workspace.slug, act.key),
        key: act.key,
        title: act.summary,
        workspaceName: act.workspace.name,
      });
      visited.add(act.id);
      queue.push(act.id);
    }
  }

  return { direct, indirect };
}
