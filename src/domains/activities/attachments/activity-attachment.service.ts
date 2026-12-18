import { GlobalRole, StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  createStoredFile,
  linkStoredFile,
  unlinkStoredFileByLinkTarget,
} from '../../../platform/storage/stored-file.service.js';
import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import type { ActivityAttachmentListItem } from './activity-attachment.types.js';
import { envNogy } from '../../../platform/env/nogy-env.js';

export function getMaxUploadBytes(): number {
  const raw = envNogy(process.env, 'UPLOAD_MAX_BYTES');
  const parsed = raw ? Number(raw) : 15 * 1024 * 1024;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15 * 1024 * 1024;
}

function userDisplayName(user: { fullName: string | null; email: string | null }): string {
  const name = user.fullName?.trim();
  if (name) return name;
  return user.email || 'Unknown';
}

async function loadActivityWorkspace(activityId: string) {
  return prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true },
  });
}

async function viewerCanDeleteAnyAttachment(params: {
  viewerUserId: string;
  viewerGlobalRole: GlobalRole;
  workspaceId: string;
}): Promise<boolean> {
  if (isAdminOrSystemAdmin(params.viewerGlobalRole)) {
    return true;
  }
  return can(params.viewerUserId, params.viewerGlobalRole, params.workspaceId, 'EDIT_ACTIVITIES');
}

function toListItem(params: {
  file: {
    id: string;
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedByUserId: string | null;
    uploadedByUser: { id: string; fullName: string | null; email: string | null } | null;
  };
  linkCreatedAt: Date;
  canDelete: boolean;
}): ActivityAttachmentListItem {
  if (!params.file.uploadedByUser) throw new Error('Attachment has no internal uploader');
  return {
    attachmentId: params.file.id,
    fileName: params.file.originalFileName,
    mimeType: params.file.mimeType,
    sizeBytes: params.file.sizeBytes,
    createdAt: params.linkCreatedAt.toISOString(),
    uploadedBy: {
      id: params.file.uploadedByUser.id,
      name: userDisplayName(params.file.uploadedByUser),
    },
    canDelete: params.canDelete,
  };
}

export async function listActivityAttachments(params: {
  activityId: string;
  viewerUserId: string;
  viewerGlobalRole: GlobalRole;
}): Promise<ActivityAttachmentListItem[] | null> {
  const activity = await loadActivityWorkspace(params.activityId);
  if (!activity) {
    return null;
  }

  const mayView = await can(
    params.viewerUserId,
    params.viewerGlobalRole,
    activity.workspaceId,
    'VIEW_ACTIVITIES'
  );
  if (!mayView) {
    throw new WorkspaceAuthzError('Access denied', 403);
  }

  const canDeleteAny = await viewerCanDeleteAnyAttachment({
    viewerUserId: params.viewerUserId,
    viewerGlobalRole: params.viewerGlobalRole,
    workspaceId: activity.workspaceId,
  });

  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.ACTIVITY,
      ownerId: params.activityId,
      kind: StoredFileKind.ATTACHMENT,
      file: { deletedAt: null },
    },
    include: {
      file: {
        include: {
          uploadedByUser: {
            select: { id: true, fullName: true, email: true },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return links.map((link) =>
    toListItem({
      file: link.file,
      linkCreatedAt: link.createdAt,
      canDelete:
        canDeleteAny || link.file.uploadedByUserId === params.viewerUserId,
    }),
  );
}

export async function uploadActivityAttachment(params: {
  activityId: string;
  uploadedByUserId: string;
  viewerGlobalRole: GlobalRole;
  buffer: Buffer;
  originalFileName: string;
  mimeType: string;
}): Promise<ActivityAttachmentListItem | null> {
  const activity = await loadActivityWorkspace(params.activityId);
  if (!activity) {
    return null;
  }

  const mayAdd = await can(
    params.uploadedByUserId,
    params.viewerGlobalRole,
    activity.workspaceId,
    'ADD_ATTACHMENTS'
  );
  if (!mayAdd) {
    throw new WorkspaceAuthzError('Access denied', 403);
  }

  const { id: fileId } = await createStoredFile({
    payload: params.buffer,
    originalFileName: params.originalFileName,
    mimeType: params.mimeType,
    uploadedByUserId: params.uploadedByUserId,
    storageDomain: 'ACTIVITY_ATTACHMENT',
  });

  const link = await linkStoredFile({
    fileId,
    ownerType: StoredFileOwnerType.ACTIVITY,
    ownerId: params.activityId,
    kind: StoredFileKind.ATTACHMENT,
  });

  const file = await prisma.storedFile.findUnique({
    where: { id: fileId },
    include: {
      uploadedByUser: {
        select: { id: true, fullName: true, email: true },
      },
    },
  });

  if (!file) {
    return null;
  }

  const canDeleteAny = await viewerCanDeleteAnyAttachment({
    viewerUserId: params.uploadedByUserId,
    viewerGlobalRole: params.viewerGlobalRole,
    workspaceId: activity.workspaceId,
  });

  return toListItem({
    file,
    linkCreatedAt: link.createdAt,
    canDelete: canDeleteAny || file.uploadedByUserId === params.uploadedByUserId,
  });
}

export async function resolveActivityAttachment(params: {
  activityId: string;
  attachmentId: string;
  /** NGDEV-467 — viewer must hold VIEW_ACTIVITIES on the activity's workspace. */
  viewerUserId: string;
  viewerGlobalRole: GlobalRole | string | undefined;
}) {
  const activity = await loadActivityWorkspace(params.activityId);
  if (!activity) {
    return null;
  }
  const mayView = await can(
    params.viewerUserId,
    params.viewerGlobalRole as GlobalRole,
    activity.workspaceId,
    'VIEW_ACTIVITIES'
  );
  if (!mayView) {
    throw new WorkspaceAuthzError('Access denied', 403);
  }

  const link = await prisma.storedFileLink.findUnique({
    where: {
      fileId_ownerType_ownerId_kind: {
        fileId: params.attachmentId,
        ownerType: StoredFileOwnerType.ACTIVITY,
        ownerId: params.activityId,
        kind: StoredFileKind.ATTACHMENT,
      },
    },
    include: {
      file: true,
    },
  });

  if (!link || link.file.deletedAt) {
    return null;
  }

  return link.file;
}

export async function deleteActivityAttachment(params: {
  activityId: string;
  attachmentId: string;
  viewerUserId: string;
  viewerGlobalRole: GlobalRole;
}): Promise<'ok' | 'not_found' | 'forbidden'> {
  const activity = await loadActivityWorkspace(params.activityId);
  if (!activity) {
    return 'not_found';
  }

  const file = await prisma.storedFile.findFirst({
    where: {
      id: params.attachmentId,
      deletedAt: null,
      links: {
        some: {
          ownerType: StoredFileOwnerType.ACTIVITY,
          ownerId: params.activityId,
          kind: StoredFileKind.ATTACHMENT,
        },
      },
    },
    select: {
      id: true,
      uploadedByUserId: true,
    },
  });

  if (!file) {
    return 'not_found';
  }

  const canDeleteAny = await viewerCanDeleteAnyAttachment({
    viewerUserId: params.viewerUserId,
    viewerGlobalRole: params.viewerGlobalRole,
    workspaceId: activity.workspaceId,
  });

  const isUploader = file.uploadedByUserId === params.viewerUserId;
  if (!canDeleteAny && !isUploader) {
    return 'forbidden';
  }

  await unlinkStoredFileByLinkTarget({
    fileId: file.id,
    ownerType: StoredFileOwnerType.ACTIVITY,
    ownerId: params.activityId,
    kind: StoredFileKind.ATTACHMENT,
  });

  return 'ok';
}
