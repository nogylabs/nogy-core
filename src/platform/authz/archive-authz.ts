import { can } from './workspace-authz.service.js';
import { WorkspaceAuthzError } from './workspace-authz.errors.js';

export async function assertViewArchive(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'VIEW_ARCHIVE');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}

export async function assertArchiveActivities(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'ARCHIVE_ACTIVITIES');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}

export async function assertArchiveWikiPages(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'ARCHIVE_WIKI_PAGES');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}

export async function assertArchiveWhiteboards(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'ARCHIVE_WHITEBOARDS');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}

export async function assertRestoreArchivedItems(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'RESTORE_ARCHIVED_ITEMS');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}

export async function assertDeleteArchivedItems(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string
): Promise<void> {
  const ok = await can(userId, globalRole as any, workspaceId, 'DELETE_ARCHIVED_ITEMS');
  if (!ok) throw new WorkspaceAuthzError('Forbidden', 403);
}
