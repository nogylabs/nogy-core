import prisma from '../../../platform/persistence/prisma.js';

/** Activity type keys assigned to a workspace's activity type scheme (all levels). */
export async function loadWorkspaceSchemeTypeKeys(
  workspaceId: string,
): Promise<{ schemeId: string | null; typeKeys: Set<string> }> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { activityTypeSchemeId: true },
  });
  if (!ws?.activityTypeSchemeId) {
    return { schemeId: null, typeKeys: new Set() };
  }

  const assignments = await prisma.activityTypeSchemeAssignment.findMany({
    where: { schemeLevel: { schemeId: ws.activityTypeSchemeId } },
    select: { type: { select: { key: true } } },
  });

  return {
    schemeId: ws.activityTypeSchemeId,
    typeKeys: new Set(assignments.map((a) => a.type.key)),
  };
}

/**
 * NG-761 — hierarchy overlap: shared ActivityType.key between child and parent schemes.
 * Returns overlapping keys (empty = no conflict).
 */
export async function findSchemeTypeKeyOverlap(
  childWorkspaceId: string,
  parentWorkspaceId: string,
): Promise<string[]> {
  const [child, parent] = await Promise.all([
    loadWorkspaceSchemeTypeKeys(childWorkspaceId),
    loadWorkspaceSchemeTypeKeys(parentWorkspaceId),
  ]);

  if (child.typeKeys.size === 0 || parent.typeKeys.size === 0) {
    return [];
  }

  const overlap: string[] = [];
  for (const key of child.typeKeys) {
    if (parent.typeKeys.has(key)) overlap.push(key);
  }
  return overlap.sort();
}

/** Same check when child workspace does not exist yet (create) — use scheme id directly. */
export async function findSchemeTypeKeyOverlapBySchemeIds(
  childSchemeId: string | null | undefined,
  parentWorkspaceId: string,
): Promise<string[]> {
  if (!childSchemeId) return [];

  const parent = await loadWorkspaceSchemeTypeKeys(parentWorkspaceId);
  if (parent.typeKeys.size === 0) return [];

  const assignments = await prisma.activityTypeSchemeAssignment.findMany({
    where: { schemeLevel: { schemeId: childSchemeId } },
    select: { type: { select: { key: true } } },
  });
  const childKeys = new Set(assignments.map((a) => a.type.key));
  if (childKeys.size === 0) return [];

  const overlap: string[] = [];
  for (const key of childKeys) {
    if (parent.typeKeys.has(key)) overlap.push(key);
  }
  return overlap.sort();
}
