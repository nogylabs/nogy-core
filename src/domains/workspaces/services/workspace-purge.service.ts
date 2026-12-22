import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  removeOrphanActivityFlowSchemasForActivityTypeScheme,
  removeOrphanScreenSchemesForActivityTypeScheme,
  removeOrphanScreensForSlugPrefix,
} from './workspace-cloned-catalog-cleanup.js';

export type PurgeStepOutcome = 'completed' | 'skipped';

export type WorkspacePurgeStep = {
  id: string;
  label: string;
  outcome: PurgeStepOutcome;
  detail?: string;
};

function pushStep(
  steps: WorkspacePurgeStep[],
  id: string,
  label: string,
  outcome: PurgeStepOutcome,
  detail?: string
): void {
  steps.push({ id, label, outcome, detail });
}

async function deleteActivityAttachmentLinks(
  tx: Prisma.TransactionClient,
  workspaceId: string
): Promise<number> {
  const ids = await tx.activity.findMany({
    where: { workspaceId },
    select: { id: true },
  });
  if (ids.length === 0) return 0;
  const chunkSize = 500;
  let total = 0;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const slice = ids.slice(i, i + chunkSize).map((r) => r.id);
    const r = await tx.storedFileLink.deleteMany({
      where: {
        ownerType: 'ACTIVITY',
        ownerId: { in: slice },
      },
    });
    total += r.count;
  }
  return total;
}

async function deleteActivitiesLeafUp(tx: Prisma.TransactionClient, workspaceId: string): Promise<number> {
  let total = 0;
  let batch: number;
  do {
    const r = await tx.activity.deleteMany({
      where: {
        workspaceId,
        children: { none: {} },
      },
    });
    batch = r.count;
    total += batch;
  } while (batch > 0);
  return total;
}

/**
 * NG-114 ordered purge inside one DB transaction. Returns step log for UI (purge progress modal).
 */
export async function executeWorkspacePurge(
  workspaceId: string,
  actorUserId: string,
  wsSnapshot: { name: string; slug: string; lifecycleStatus: string }
): Promise<WorkspacePurgeStep[]> {
  const steps: WorkspacePurgeStep[] = [];

  await prisma.$transaction(async (tx) => {
    const w = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        slug: true,
        screenSchemeId: true,
        activityFlowSchemaId: true,
        activityTypeSchemeId: true,
        screenScheme: { select: { id: true, name: true, fieldSchemeId: true } },
        activityFlowSchema: { select: { id: true, name: true, isDefault: true } },
        activityTypeScheme: { select: { id: true, name: true, isDefault: true } },
      },
    });
    if (!w) {
      throw new Error('Workspace not found');
    }

    const linkCount = await deleteActivityAttachmentLinks(tx, workspaceId);
    pushStep(
      steps,
      'attachment_links',
      'Remove activity attachment links',
      'completed',
      linkCount ? `Removed ${linkCount} link(s)` : 'No attachment links'
    );

    const actCount = await deleteActivitiesLeafUp(tx, workspaceId);
    pushStep(
      steps,
      'activities',
      'Remove activities',
      'completed',
      actCount ? `Removed ${actCount} activit${actCount === 1 ? 'y' : 'ies'}` : 'No activities'
    );

    const boardCount = await tx.board.deleteMany({ where: { workspaceId } });
    pushStep(
      steps,
      'boards',
      'Remove boards',
      'completed',
      boardCount.count ? `Removed ${boardCount.count} board(s)` : 'No boards'
    );

    // NG-735 / NGB-072 — explicit wiki + whiteboard removal before workspace cascade.
    // WikiPage rows cascade from WikiSpace; delete spaces (and pages) first for a clear progress step.
    const wikiPageCount = await tx.wikiPage.count({
      where: { wikiSpace: { workspaceId } },
    });
    const wikiSpaceCount = await tx.wikiSpace.deleteMany({ where: { workspaceId } });
    pushStep(
      steps,
      'wiki',
      'Remove wiki pages',
      'completed',
      wikiSpaceCount.count
        ? `Removed ${wikiPageCount} page(s) across ${wikiSpaceCount.count} space(s)`
        : 'No wiki spaces'
    );

    const whiteboardCount = await tx.whiteboard.deleteMany({ where: { workspaceId } });
    pushStep(
      steps,
      'whiteboards',
      'Remove whiteboards',
      'completed',
      whiteboardCount.count
        ? `Removed ${whiteboardCount.count} whiteboard(s)`
        : 'No whiteboards'
    );

    const screenId = w.screenSchemeId;
    if (!screenId || !w.screenScheme) {
      pushStep(steps, 'screen_scheme', 'Activity screen scheme', 'skipped', 'None linked');
      pushStep(steps, 'field_scheme', 'Activity field scheme', 'skipped', 'No screen scheme');
    } else {
      const screenRef = await tx.workspace.count({ where: { screenSchemeId: screenId } });
      const sn = w.screenScheme.name;
      if (screenRef > 1) {
        pushStep(
          steps,
          'screen_scheme',
          'Activity screen scheme',
          'skipped',
          `“${sn}” is shared with other workspace(s) — kept`
        );
        pushStep(
          steps,
          'field_scheme',
          'Activity field scheme',
          'skipped',
          'Screen scheme retained'
        );
      } else {
        const fieldSchemeId = w.screenScheme.fieldSchemeId;
        await tx.workspace.update({
          where: { id: workspaceId },
          data: { screenSchemeId: null },
        });
        await tx.screenScheme.delete({ where: { id: screenId } });
        pushStep(steps, 'screen_scheme', 'Activity screen scheme', 'completed', `Removed “${sn}”`);

        if (fieldSchemeId) {
          const fsName =
            (
              await tx.fieldScheme.findUnique({
                where: { id: fieldSchemeId },
                select: { name: true },
              })
            )?.name ?? 'Field scheme';
          const fsRef = await tx.screenScheme.count({ where: { fieldSchemeId } });
          if (fsRef === 0) {
            await tx.fieldScheme.delete({ where: { id: fieldSchemeId } });
            pushStep(steps, 'field_scheme', 'Activity field scheme', 'completed', `Removed “${fsName}”`);
          } else {
            pushStep(
              steps,
              'field_scheme',
              'Activity field scheme',
              'skipped',
              `“${fsName}” still used by ${fsRef} screen scheme(s) — kept`
            );
          }
        } else {
          pushStep(steps, 'field_scheme', 'Activity field scheme', 'skipped', 'No field scheme on screen scheme');
        }
      }
    }

    const afsId = w.activityFlowSchemaId;
    const afs = w.activityFlowSchema;
    if (!afsId || !afs) {
      pushStep(steps, 'flow_schema', 'Activity flow schema', 'skipped', 'None linked');
    } else if (afs.isDefault) {
      pushStep(
        steps,
        'flow_schema',
        'Activity flow schema',
        'skipped',
        `“${afs.name}” is a default template — kept`
      );
    } else {
      const flowRef = await tx.workspace.count({ where: { activityFlowSchemaId: afsId } });
      if (flowRef > 1) {
        pushStep(
          steps,
          'flow_schema',
          'Activity flow schema',
          'skipped',
          `“${afs.name}” is shared — kept`
        );
      } else {
        const assigns = await tx.activityFlowAssignment.findMany({
          where: { flowSchemaId: afsId },
          select: { flowId: true },
        });
        const flowIds = [...new Set(assigns.map((a) => a.flowId))];
        await tx.workspace.update({
          where: { id: workspaceId },
          data: { activityFlowSchemaId: null },
        });
        await tx.activityFlowSchema.delete({ where: { id: afsId } });
        let orphanRemoved = 0;
        for (const fid of flowIds) {
          const left = await tx.activityFlowAssignment.count({ where: { flowId: fid } });
          if (left === 0) {
            await tx.activityFlow.delete({ where: { id: fid } });
            orphanRemoved++;
          }
        }
        pushStep(
          steps,
          'flow_schema',
          'Activity flow schema',
          'completed',
          `Removed “${afs.name}”${orphanRemoved ? `; ${orphanRemoved} orphan flow(s)` : ''}`
        );
      }
    }

    const atsId = w.activityTypeSchemeId;
    const ats = w.activityTypeScheme;
    if (!atsId || !ats) {
      pushStep(steps, 'type_scheme', 'Activity type scheme', 'skipped', 'None linked');
    } else if (ats.isDefault) {
      pushStep(
        steps,
        'type_scheme',
        'Activity type scheme',
        'skipped',
        `“${ats.name}” is a default template — kept`
      );
    } else {
      const removedOrphanSs = await removeOrphanScreenSchemesForActivityTypeScheme(tx, atsId);
      const removedOrphanAfs = await removeOrphanActivityFlowSchemasForActivityTypeScheme(tx, atsId);
      if (removedOrphanSs > 0 || removedOrphanAfs > 0) {
        pushStep(
          steps,
          'catalog_orphans',
          'Remove orphan catalog rows',
          'completed',
          `${removedOrphanSs} screen scheme(s), ${removedOrphanAfs} flow schema(s) with no workspace`
        );
      }

      const typeRef = await tx.workspace.count({ where: { activityTypeSchemeId: atsId } });
      const sr = await tx.screenScheme.count({ where: { activityTypeSchemeId: atsId } });
      const fr = await tx.activityFlowSchema.count({ where: { activityTypeSchemeId: atsId } });
      if (typeRef > 1) {
        pushStep(
          steps,
          'type_scheme',
          'Activity type scheme',
          'skipped',
          `“${ats.name}” is shared — kept`
        );
      } else if (sr > 0 || fr > 0) {
        pushStep(
          steps,
          'type_scheme',
          'Activity type scheme',
          'skipped',
          `“${ats.name}” still referenced by catalog — kept`
        );
      } else {
        await tx.workspace.update({
          where: { id: workspaceId },
          data: { activityTypeSchemeId: null },
        });
        await tx.activityTypeScheme.delete({ where: { id: atsId } });
        pushStep(steps, 'type_scheme', 'Activity type scheme', 'completed', `Removed “${ats.name}”`);
      }
    }

    const orphanScreensRemoved = await removeOrphanScreensForSlugPrefix(tx, w.slug);
    if (orphanScreensRemoved > 0) {
      pushStep(
        steps,
        'orphan_screens',
        'Remove orphaned cloned screens',
        'completed',
        `removed ${orphanScreensRemoved} unassigned screen(s) named “${w.slug}:…”`
      );
    }

    await tx.favorite.deleteMany({
      where: { targetType: 'WORKSPACE', targetId: workspaceId },
    });
    pushStep(steps, 'favorites', 'Remove workspace favorites', 'completed', 'Done');

    await tx.auditLog.create({
      data: {
        actorId: actorUserId,
        action: 'WORKSPACE_PURGED',
        targetType: 'WORKSPACE',
        targetId: workspaceId,
        data: {
          previousLifecycle: wsSnapshot.lifecycleStatus,
          name: wsSnapshot.name,
          slug: wsSnapshot.slug,
        },
      },
    });
    pushStep(steps, 'audit', 'Write purge audit event', 'completed', 'Done');

    // Preserve hostname reservations while clearing the former workspace's proof.
    await tx.portalDomain.updateMany({
      where: { portal: { workspaceId } },
      data: { primary: false, state: 'DISABLED', detachedAt: new Date(), challengeHash: null,
        proofValidUntil: null, routingState: 'PENDING', tlsState: 'PENDING',
        challengeGeneration: { increment: 1 }, revision: { increment: 1 } },
    });
    await tx.workspace.delete({ where: { id: workspaceId } });
    pushStep(steps, 'workspace', 'Remove workspace record', 'completed', 'Workspace permanently deleted');
  });

  return steps;
}
