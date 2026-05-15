import type { Prisma } from '@prisma/client';

/**
 * Remove ScreenScheme rows that reference `activityTypeSchemeId` but are not linked
 * from any Workspace. These orphans block ActivityTypeScheme purge (NG-026 / NGB-026).
 */
export async function removeOrphanScreenSchemesForActivityTypeScheme(
  tx: Prisma.TransactionClient,
  activityTypeSchemeId: string
): Promise<number> {
  let removed = 0;
  for (;;) {
    const next = await tx.screenScheme.findFirst({
      where: {
        activityTypeSchemeId,
        Workspace: { none: {} },
      },
      select: { id: true },
    });
    if (!next) break;
    await tx.screenScheme.delete({ where: { id: next.id } });
    removed++;
  }
  return removed;
}

/**
 * Remove non-default ActivityFlowSchema rows tied to `activityTypeSchemeId` that no
 * workspace references, including orphan ActivityFlow rows (same pattern as NG-114 purge).
 */
export async function removeOrphanActivityFlowSchemasForActivityTypeScheme(
  tx: Prisma.TransactionClient,
  activityTypeSchemeId: string
): Promise<number> {
  const orphans = await tx.activityFlowSchema.findMany({
    where: {
      activityTypeSchemeId,
      isDefault: false,
      workspaces: { none: {} },
    },
    select: { id: true },
  });
  let removed = 0;
  for (const o of orphans) {
    const assigns = await tx.activityFlowAssignment.findMany({
      where: { flowSchemaId: o.id },
      select: { flowId: true },
    });
    const flowIds = [...new Set(assigns.map((a) => a.flowId))];
    await tx.activityFlowSchema.delete({ where: { id: o.id } });
    for (const fid of flowIds) {
      const left = await tx.activityFlowAssignment.count({ where: { flowId: fid } });
      if (left === 0) {
        await tx.activityFlow.delete({ where: { id: fid } });
      }
    }
    removed++;
  }
  return removed;
}

/**
 * Screens left after ScreenScheme delete (assignments cascade away) keep unique names
 * and block re-bootstrap. Remove only unassigned screens whose names use the workspace
 * clone prefix (`{slug}:`), matching clone-screen-scheme.ts naming.
 */
export async function removeOrphanScreensForSlugPrefix(
  tx: Prisma.TransactionClient,
  slug: string
): Promise<number> {
  const namePrefix = `${slug}:`;
  const rows = await tx.screen.findMany({
    where: {
      name: { startsWith: namePrefix },
      assignments: { none: {} },
    },
    select: { id: true },
  });
  for (const r of rows) {
    await tx.screen.delete({ where: { id: r.id } });
  }
  return rows.length;
}

async function deleteOneOrphanFlowSchemaWithFlows(
  tx: Prisma.TransactionClient,
  flowSchemaId: string
): Promise<void> {
  const assigns = await tx.activityFlowAssignment.findMany({
    where: { flowSchemaId },
    select: { flowId: true },
  });
  const flowIds = [...new Set(assigns.map((a) => a.flowId))];
  await tx.activityFlowSchema.delete({ where: { id: flowSchemaId } });
  for (const fid of flowIds) {
    const left = await tx.activityFlowAssignment.count({ where: { flowId: fid } });
    if (left === 0) {
      await tx.activityFlow.delete({ where: { id: fid } });
    }
  }
}

/**
 * Transactional wipe of reserved clone catalog for a workspace key (e.g. `ONBOARDING`)
 * when no workspace row exists — repairs partial bootstrap / purge leaks before NG-099
 * re-provision (NGB-026).
 */
export async function purgeOrphanGlobalsForWorkspaceKey(
  tx: Prisma.TransactionClient,
  key: string
): Promise<void> {
  const prefix = `${key}:`;

  for (;;) {
    const afs = await tx.activityFlowSchema.findFirst({
      where: {
        isDefault: false,
        workspaces: { none: {} },
        OR: [{ name: { startsWith: prefix } }, { activityTypeScheme: { name: { startsWith: prefix } } }],
      },
      select: { id: true },
    });
    if (!afs) break;
    await deleteOneOrphanFlowSchemaWithFlows(tx, afs.id);
  }

  for (;;) {
    const ss = await tx.screenScheme.findFirst({
      where: {
        Workspace: { none: {} },
        OR: [{ name: { startsWith: prefix } }, { activityTypeScheme: { name: { startsWith: prefix } } }],
      },
      select: { id: true },
    });
    if (!ss) break;
    await tx.screenScheme.delete({ where: { id: ss.id } });
  }

  for (;;) {
    const fs = await tx.fieldScheme.findFirst({
      where: {
        name: { startsWith: prefix },
        screenSchemes: { none: {} },
      },
      select: { id: true },
    });
    if (!fs) break;
    await tx.fieldScheme.delete({ where: { id: fs.id } });
  }

  const atsRows = await tx.activityTypeScheme.findMany({
    where: {
      name: { startsWith: prefix },
      workspaces: { none: {} },
    },
    select: { id: true },
  });
  for (const row of atsRows) {
    await tx.activityTypeScheme.delete({ where: { id: row.id } });
  }

  await removeOrphanScreensForSlugPrefix(tx, key);

  for (;;) {
    const flow = await tx.activityFlow.findFirst({
      where: {
        name: { startsWith: prefix },
        assignments: { none: {} },
      },
      select: { id: true },
    });
    if (!flow) break;
    await tx.activityFlow.delete({ where: { id: flow.id } });
  }
}
