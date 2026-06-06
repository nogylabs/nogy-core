import prisma from '../../../platform/persistence/prisma.js';
import { collectActiveActivitySubtreeIds } from './activity-archive-subtree.js';

export type ActivityArchiveImpact = {
  selectedCount: number;
  childActivities: number;
  totalActivities: number;
};

async function workspaceIdForActivity(activityId: string): Promise<string | null> {
  const row = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { workspaceId: true },
  });
  return row?.workspaceId ?? null;
}

/** Pre-flight counts for archive confirm modals (NG-715-P12). */
export async function getActivityArchiveImpact(args: {
  ids: string[];
  workspaceId?: string;
}): Promise<ActivityArchiveImpact> {
  const ids = [...new Set(args.ids.filter(Boolean))];
  const selectedSet = new Set(ids);
  const unionIds = new Set<string>();

  for (const id of ids) {
    const workspaceId = args.workspaceId ?? (await workspaceIdForActivity(id));
    if (!workspaceId) continue;
    const subtree = await collectActiveActivitySubtreeIds(id, workspaceId);
    for (const nodeId of subtree) {
      unionIds.add(nodeId);
    }
  }

  const childActivities = [...unionIds].filter((id) => !selectedSet.has(id)).length;

  return {
    selectedCount: ids.length,
    childActivities,
    totalActivities: unionIds.size,
  };
}
