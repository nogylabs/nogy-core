import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertWorkspaceReadable,
  can,
  getEffectiveWorkspaceRole,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getArchiveCounts } from '../services/archive-list.service.js';
import { canManagePortalsFromFacts, canViewPortalSettingsFromFacts } from '../../portals/core/portal-capabilities.js';

const router = Router();

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

/** GET /api/workspaces/:id/capabilities — shell + settings UX (NG-089 / NG-090). */
router.get('/:id/capabilities', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);

    const gate = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { lifecycleStatus: true, ownerUserId: true,type:true },
    });
    const archived = gate?.lifecycleStatus === 'ARCHIVED';
    const archiveCounts = await getArchiveCounts(workspaceId);

    if (isSystemAdmin(globalRole) || isAdmin(globalRole)) {
      return res.json({
        workspaceType:gate?.type, lifecycleStatus: gate?.lifecycleStatus ?? 'ACTIVE',
        canAccessWorkspaceSettings: true,
        canConfigureWorkspace: !archived,
        canManagePortals: canManagePortalsFromFacts({
          lifecycleStatus: gate?.lifecycleStatus,
          isOwner: gate?.ownerUserId === userId,
          isManagerWithConfigure: false,
          isSystemOrAdmin: true,
        }),
        canViewPortalSettings: canViewPortalSettingsFromFacts({
          lifecycleStatus: gate?.lifecycleStatus,
          isOwner: gate?.ownerUserId === userId,
          isMemberOrManager: true,
          isSystemOrAdmin: true,
        }),
        canAccessDeskCustomers: (gate?.type === 'SERVICE_DESK' || gate?.type === 'DOCUMENTATION') && !archived,
        canManageBoards: !archived,
        canViewWiki: true,
        canEditWiki: !archived,
        canManageWiki: !archived,
        canViewWhiteboard: true,
        canEditWhiteboard: !archived,
        canManageWhiteboard: !archived,
        canViewArchive: true,
        canArchiveActivities: !archived,
        canArchiveWikiPages: !archived,
        canArchiveWhiteboards: !archived,
        canRestoreArchivedItems: !archived,
        canDeleteArchivedItems: !archived,
        canViewActivities: true,
        canCreateActivities: !archived,
        canEditActivities: !archived,
        canTransitionActivities: !archived,
        canAssignActivities: !archived,
        canComment: !archived,
        canAddAttachments: !archived,
        canManageOthersTime: !archived,
        archiveCounts,
      });
    }

    const effective = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
    const canAccessWorkspaceSettings = effective !== 'NONE' && effective !== 'WORKSPACE_GUEST_IMPLICIT';

    const [
      canConfigureWorkspace,
      canManageBoards,
      canViewWiki,
      canEditWiki,
      canManageWiki,
      canViewWhiteboard,
      canEditWhiteboard,
      canManageWhiteboard,
      canViewArchive,
      canArchiveActivities,
      canArchiveWikiPages,
      canArchiveWhiteboards,
      canRestoreArchivedItems,
      canDeleteArchivedItems,
      canViewActivities,
      canCreateActivities,
      canEditActivities,
      canTransitionActivities,
      canAssignActivities,
      canComment,
      canAddAttachments,
    ] = archived
      ? [
          false,
          false,
          true,
          false,
          false,
          true,
          false,
          false,
          true,
          false,
          false,
          false,
          false,
          false,
          true,
          false,
          false,
          false,
          false,
          false,
          false,
        ]
      : await Promise.all([
          can(userId, globalRole, workspaceId, 'CONFIGURE_WORKSPACE'),
          can(userId, globalRole, workspaceId, 'MANAGE_BOARDS'),
          can(userId, globalRole, workspaceId, 'VIEW_WIKI'),
          can(userId, globalRole, workspaceId, 'EDIT_WIKI'),
          can(userId, globalRole, workspaceId, 'MANAGE_WIKI'),
          can(userId, globalRole, workspaceId, 'VIEW_WHITEBOARD'),
          can(userId, globalRole, workspaceId, 'EDIT_WHITEBOARD'),
          can(userId, globalRole, workspaceId, 'MANAGE_WHITEBOARD'),
          can(userId, globalRole, workspaceId, 'VIEW_ARCHIVE'),
          can(userId, globalRole, workspaceId, 'ARCHIVE_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'ARCHIVE_WIKI_PAGES'),
          can(userId, globalRole, workspaceId, 'ARCHIVE_WHITEBOARDS'),
          can(userId, globalRole, workspaceId, 'RESTORE_ARCHIVED_ITEMS'),
          can(userId, globalRole, workspaceId, 'DELETE_ARCHIVED_ITEMS'),
          can(userId, globalRole, workspaceId, 'VIEW_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'CREATE_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'EDIT_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'TRANSITION_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'ASSIGN_ACTIVITIES'),
          can(userId, globalRole, workspaceId, 'COMMENT'),
          can(userId, globalRole, workspaceId, 'ADD_ATTACHMENTS'),
        ]);

    const canManageOthersTime =
      !archived &&
      (effective === 'WORKSPACE_OWNER' ||
        effective === 'WORKSPACE_MANAGER' ||
        isAdmin(globalRole) ||
        isSystemAdmin(globalRole));

    const canManagePortals = canManagePortalsFromFacts({
      lifecycleStatus: gate?.lifecycleStatus,
      isOwner: gate?.ownerUserId === userId || effective === 'WORKSPACE_OWNER',
      isManagerWithConfigure: effective === 'WORKSPACE_MANAGER' && canConfigureWorkspace,
      isSystemOrAdmin: false,
    });
    const canViewPortalSettings = canViewPortalSettingsFromFacts({
      lifecycleStatus: gate?.lifecycleStatus,
      isOwner: gate?.ownerUserId === userId || effective === 'WORKSPACE_OWNER',
      isMemberOrManager:
        effective === 'WORKSPACE_OWNER' || effective === 'WORKSPACE_MANAGER' || effective === 'WORKSPACE_MEMBER',
      isSystemOrAdmin: false,
    });
    const canAccessDeskCustomers =
      !archived &&
      (gate?.type === 'SERVICE_DESK' || gate?.type === 'DOCUMENTATION') &&
      (effective === 'WORKSPACE_OWNER' || effective === 'WORKSPACE_MANAGER' || effective === 'WORKSPACE_MEMBER');

    return res.json({
      workspaceType:gate?.type, lifecycleStatus: gate?.lifecycleStatus ?? 'ACTIVE',
      canAccessWorkspaceSettings,
      canConfigureWorkspace,
      canManagePortals,
      canViewPortalSettings,
      canAccessDeskCustomers,
      canManageBoards,
      canViewWiki,
      canEditWiki,
      canManageWiki,
      canViewWhiteboard,
      canEditWhiteboard,
      canManageWhiteboard,
      canViewArchive,
      canArchiveActivities,
      canArchiveWikiPages,
      canArchiveWhiteboards,
      canRestoreArchivedItems,
      canDeleteArchivedItems,
      canViewActivities,
      canCreateActivities,
      canEditActivities,
      canTransitionActivities,
      canAssignActivities,
      canComment,
      canAddAttachments,
      canManageOthersTime,
      archiveCounts,
    });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('workspaces capabilities GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load workspace capabilities' });
  }
});

export default router;
