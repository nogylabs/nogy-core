import prisma from '../../../platform/persistence/prisma.js';

export type WorkspacePurgePreviewDto = {
  eligible: boolean;
  blockReason?: string;
  counts: {
    activities: number;
    boards: number;
    memberships: number;
    attachmentLinks: number;
    childWorkspaces: number;
    /** NG-735 / NGB-072 — wiki pages in this workspace's spaces (cascade on purge). */
    wikiPages: number;
    /** NG-735 / NGB-072 — whiteboards owned by this workspace (cascade on purge). */
    whiteboards: number;
  };
  /** Human-readable lines for the permanent-delete modal (NG-114 Q114.4). */
  warningLines: string[];
};

async function countActivityAttachmentLinks(workspaceId: string): Promise<number> {
  const ids = await prisma.activity.findMany({
    where: { workspaceId },
    select: { id: true },
  });
  if (ids.length === 0) return 0;
  return prisma.storedFileLink.count({
    where: {
      ownerType: 'ACTIVITY',
      ownerId: { in: ids.map((a) => a.id) },
    },
  });
}

/**
 * Read-only summary for **Permanently delete workspace** modal (NG-114 Q114.4).
 * Aligns with planned purge rules: skip-not-fail shared schemes; never delete defaults.
 */
export async function buildWorkspacePurgePreview(workspaceId: string): Promise<WorkspacePurgePreviewDto> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      lifecycleStatus: true,
      screenSchemeId: true,
      activityFlowSchemaId: true,
      activityTypeSchemeId: true,
      screenScheme: {
        select: {
          id: true,
          name: true,
          fieldSchemeId: true,
          fieldScheme: { select: { id: true, name: true } },
        },
      },
      activityFlowSchema: { select: { id: true, name: true, isDefault: true } },
      activityTypeScheme: { select: { id: true, name: true, isDefault: true } },
      _count: {
        select: {
          activities: true,
          boards: true,
          memberships: true,
          children: true,
        },
      },
    },
  });

  if (!ws) {
    return {
      eligible: false,
      blockReason: 'Workspace not found',
      counts: {
        activities: 0,
        boards: 0,
        memberships: 0,
        attachmentLinks: 0,
        childWorkspaces: 0,
        wikiPages: 0,
        whiteboards: 0,
      },
      warningLines: ['Workspace not found.'],
    };
  }

  const [attachmentLinks, wikiPages, whiteboards] = await Promise.all([
    countActivityAttachmentLinks(workspaceId),
    prisma.wikiPage.count({
      where: { wikiSpace: { workspaceId } },
    }),
    prisma.whiteboard.count({ where: { workspaceId } }),
  ]);

  const counts = {
    activities: ws._count.activities,
    boards: ws._count.boards,
    memberships: ws._count.memberships,
    attachmentLinks,
    childWorkspaces: ws._count.children,
    wikiPages,
    whiteboards,
  };

  const warningLines: string[] = [
    `${counts.activities} activit${counts.activities === 1 ? 'y' : 'ies'}`,
    `${counts.boards} board${counts.boards === 1 ? '' : 's'}`,
    `${counts.wikiPages} wiki page${counts.wikiPages === 1 ? '' : 's'}`,
    `${counts.whiteboards} whiteboard${counts.whiteboards === 1 ? '' : 's'}`,
    `${counts.memberships} membership${counts.memberships === 1 ? '' : 's'}`,
  ];
  if (counts.attachmentLinks > 0) {
    warningLines.push(
      `${counts.attachmentLinks} activity attachment link${counts.attachmentLinks === 1 ? '' : 's'} (database rows; object storage cleanup is MVP1 — NG-202)`
    );
  }

  let eligible = true;
  let blockReason: string | undefined;

  if (ws.lifecycleStatus !== 'ARCHIVED') {
    eligible = false;
    blockReason = 'Only archived workspaces can be permanently deleted.';
    warningLines.unshift(blockReason);
    return { eligible, blockReason, counts, warningLines };
  }

  if (counts.childWorkspaces > 0) {
    eligible = false;
    blockReason = `This workspace has ${counts.childWorkspaces} child workspace(s). Remove or re-parent them before purge.`;
    warningLines.unshift(blockReason);
    return { eligible, blockReason, counts, warningLines };
  }

  // Screen scheme
  if (ws.screenSchemeId && ws.screenScheme) {
    const screenRef = await prisma.workspace.count({
      where: { screenSchemeId: ws.screenSchemeId },
    });
    const sn = ws.screenScheme.name;
    if (screenRef > 1) {
      warningLines.push(
        `Screen scheme “${sn}” — shared with ${screenRef - 1} other workspace(s); catalog row will be kept (not deleted).`
      );
    } else {
      warningLines.push(`Screen scheme “${sn}” — only this workspace; catalog row will be removed (assignments only; Screen catalog unchanged).`);
    }

    const f = ws.screenScheme.fieldScheme;
    if (f) {
      const fieldRef = await prisma.screenScheme.count({
        where: { fieldSchemeId: f.id },
      });
      if (screenRef > 1) {
        warningLines.push(`Field scheme “${f.name}” — kept (screen scheme is still shared).`);
      } else if (fieldRef <= 1) {
        warningLines.push(`Field scheme “${f.name}” — only this screen scheme used it; catalog row will be removed.`);
      } else {
        warningLines.push(
          `Field scheme “${f.name}” — used by ${fieldRef} screen scheme(s); catalog row will be kept after screen scheme removal.`
        );
      }
    }
  } else {
    warningLines.push('No screen scheme linked.');
  }

  // Activity flow schema
  if (ws.activityFlowSchemaId && ws.activityFlowSchema) {
    const afs = ws.activityFlowSchema;
    if (afs.isDefault) {
      warningLines.push(`Activity flow schema “${afs.name}” — default template; will be kept (not deleted).`);
    } else {
      const flowRef = await prisma.workspace.count({
        where: { activityFlowSchemaId: afs.id },
      });
      if (flowRef > 1) {
        warningLines.push(
          `Activity flow schema “${afs.name}” — shared with ${flowRef - 1} other workspace(s); catalog row will be kept.`
        );
      } else {
        warningLines.push(`Activity flow schema “${afs.name}” — only this workspace; catalog row will be removed (orphan flows cleaned per NG-114).`);
      }
    }
  } else {
    warningLines.push('No activity flow schema linked.');
  }

  // Activity type scheme
  if (ws.activityTypeSchemeId && ws.activityTypeScheme) {
    const ats = ws.activityTypeScheme;
    if (ats.isDefault) {
      warningLines.push(`Activity type scheme “${ats.name}” — default template; will be kept (not deleted).`);
    } else {
      const typeRef = await prisma.workspace.count({
        where: { activityTypeSchemeId: ats.id },
      });
      if (typeRef > 1) {
        warningLines.push(
          `Activity type scheme “${ats.name}” — shared with ${typeRef - 1} other workspace(s); catalog row will be kept.`
        );
      } else {
        warningLines.push(
          `Activity type scheme “${ats.name}” — only this workspace; catalog row will be removed if no other references remain. Orphan screen schemes / flow schemas with no workspace are removed first (NG-026).`
        );
      }
    }
  } else {
    warningLines.push('No activity type scheme linked.');
  }

  warningLines.push(
    'Object storage bytes for old attachments are not deleted in MVP0 (see NG-202). Workspace matrix, notifications, and favorites targeting this workspace are removed with the workspace.'
  );

  return { eligible, blockReason, counts, warningLines };
}
