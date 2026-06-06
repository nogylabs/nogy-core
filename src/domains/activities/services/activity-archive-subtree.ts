import prisma from '../../../platform/persistence/prisma.js';

/** Active child activity ids in subtree (includes rootId). NG-715-P6 cascade archive. */
export async function collectActiveActivitySubtreeIds(
  rootId: string,
  workspaceId: string,
): Promise<string[]> {
  const rows = await prisma.activity.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, parentId: true },
  });
  const childrenByParent = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parentId) continue;
    const list = childrenByParent.get(row.parentId) ?? [];
    list.push(row.id);
    childrenByParent.set(row.parentId, list);
  }
  const out: string[] = [];
  const stack = [rootId];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const kid of childrenByParent.get(id) ?? []) {
      stack.push(kid);
    }
  }
  return out;
}

/** Count active descendants excluding root (for archive confirm modals). */
export async function countActiveActivityDescendants(
  rootId: string,
  workspaceId: string,
): Promise<number> {
  const ids = await collectActiveActivitySubtreeIds(rootId, workspaceId);
  return Math.max(0, ids.length - 1);
}
