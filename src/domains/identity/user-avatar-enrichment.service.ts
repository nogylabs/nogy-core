import { StoredFileKind, StoredFileOwnerType } from '@prisma/client';
import type { Response } from 'express';
import prisma from '../../platform/persistence/prisma.js';
import { getStoredFileBufferById } from '../../platform/storage/stored-file.service.js';
import { isAdmin, isSystemAdmin } from '../access-control/policies/index.js';
import { listDiscoverableWorkspaceIds } from '../../platform/authz/workspace-authz.service.js';
import type { AvatarMeta, UserLiteCore, UserLiteDto } from './user-lite.dto.js';
import { applyUserLiteDisplay, isAnonymizedUser } from './user-lite.dto.js';

/** Latest AVATAR link per user (by `createdAt` desc). */
export async function loadAvatarMetaByUserIds(userIds: string[]): Promise<Map<string, AvatarMeta>> {
  const uniq = [...new Set(userIds.filter(Boolean))];
  if (uniq.length === 0) return new Map();

  const links = await prisma.storedFileLink.findMany({
    where: {
      ownerType: StoredFileOwnerType.USER,
      ownerId: { in: uniq },
      kind: StoredFileKind.AVATAR,
    },
    orderBy: { createdAt: 'desc' },
    include: {
      file: {
        select: {
          id: true,
          mimeType: true,
          deletedAt: true,
          updatedAt: true,
          checksumSha256: true,
        },
      },
    },
  });

  const out = new Map<string, AvatarMeta>();
  for (const link of links) {
    if (out.has(link.ownerId)) continue;
    const f = link.file;
    if (!f || f.deletedAt) continue;
    out.set(link.ownerId, {
      fileId: link.fileId,
      updatedAt: f.updatedAt,
      checksumSha256: f.checksumSha256 ?? '',
      mimeType: f.mimeType,
    });
  }
  return out;
}

export async function loadLifecycleStatusByUserIds(
  userIds: string[],
): Promise<Map<string, import('@prisma/client').UserLifecycleStatus>> {
  const uniq = [...new Set(userIds.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: uniq } },
    select: { id: true, lifecycleStatus: true },
  });
  return new Map(rows.map((r) => [r.id, r.lifecycleStatus]));
}

export function mergeLifecycleIntoUserCores(
  users: Iterable<UserLiteCore | null | undefined>,
  lifecycleByUserId: Map<string, import('@prisma/client').UserLifecycleStatus>,
): void {
  for (const u of users) {
    if (!u?.id) continue;
    const ls = lifecycleByUserId.get(u.id);
    if (ls) u.lifecycleStatus = ls;
  }
}

export function toUserLiteDto(user: UserLiteCore, avatarByUserId: Map<string, AvatarMeta>): UserLiteDto {
  const display = applyUserLiteDisplay(user);
  const anonymized = isAnonymizedUser(display);
  const av = anonymized ? undefined : avatarByUserId.get(user.id);
  const fileId = av?.fileId ?? null;
  return {
    id: display.id,
    email: display.email,
    fullName: display.fullName,
    lifecycleStatus: display.lifecycleStatus,
    avatarFileId: fileId,
    avatarVersion: fileId,
    avatarUpdatedAt: av ? av.updatedAt.toISOString() : null,
    avatarUrl: fileId ? `/api/users/${user.id}/avatar?v=${encodeURIComponent(fileId)}` : null,
  };
}

export function nullableUserLite(
  user: UserLiteCore | null | undefined,
  avatarByUserId: Map<string, AvatarMeta>,
): UserLiteDto | null {
  if (!user) return null;
  return toUserLiteDto(user, avatarByUserId);
}

/** Collect reporter/assignee ids from a flat list of activity-shaped rows. */
export function collectReporterAssigneeIds(rows: Iterable<{ reporter?: UserLiteCore | null; assignee?: UserLiteCore | null }>): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.reporter?.id) ids.add(row.reporter.id);
    if (row.assignee?.id) ids.add(row.assignee.id);
  }
  return [...ids];
}

export function enrichActivityListRows<T extends { reporter?: UserLiteCore | null; assignee?: UserLiteCore | null }>(
  rows: T[],
  avatarByUserId: Map<string, AvatarMeta>,
): (T & { reporter: UserLiteDto | null; assignee: UserLiteDto | null })[] {
  return rows.map((row) => ({
    ...row,
    reporter: nullableUserLite(row.reporter ?? null, avatarByUserId),
    assignee: nullableUserLite(row.assignee ?? null, avatarByUserId),
  })) as any;
}

/** Single activity row (create/update payloads) — reporter, assignee, optional creator. */
export async function enrichActivityShallowUsers(row: any): Promise<void> {
  const ids = new Set(collectReporterAssigneeIds([row]));
  if (row.creator?.id) ids.add(row.creator.id);
  const [map, lifecycleMap] = await Promise.all([
    loadAvatarMetaByUserIds([...ids]),
    loadLifecycleStatusByUserIds([...ids]),
  ]);
  mergeLifecycleIntoUserCores([row.reporter, row.assignee, row.creator], lifecycleMap);
  row.reporter = nullableUserLite(row.reporter, map);
  row.assignee = nullableUserLite(row.assignee, map);
  if (row.creator !== undefined) row.creator = nullableUserLite(row.creator, map);
}

/** In-place: activity detail + nested `children[]` reporter/assignee/creator. */
export async function enrichActivityGraphUsers(activity: any): Promise<void> {
  const ids = new Set<string>();
  const take = (u: any) => {
    if (u?.id) ids.add(u.id);
  };
  take(activity.reporter);
  take(activity.assignee);
  take(activity.creator);
  for (const ch of activity.children || []) {
    take(ch.reporter);
    take(ch.assignee);
  }
  const [map, lifecycleMap] = await Promise.all([
    loadAvatarMetaByUserIds([...ids]),
    loadLifecycleStatusByUserIds([...ids]),
  ]);
  mergeLifecycleIntoUserCores(
    [activity.reporter, activity.assignee, activity.creator, ...(activity.children || []).flatMap((ch: any) => [ch.reporter, ch.assignee])],
    lifecycleMap,
  );
  activity.reporter = nullableUserLite(activity.reporter, map);
  activity.assignee = nullableUserLite(activity.assignee, map);
  activity.creator = nullableUserLite(activity.creator, map);
  for (const ch of activity.children || []) {
    ch.reporter = nullableUserLite(ch.reporter, map);
    ch.assignee = nullableUserLite(ch.assignee, map);
  }
}

/**
 * MVP0 (NGB-020): viewer may load target avatar if they share discoverable workspace overlap
 * or are admin / self.
 */
export async function viewerMayLoadUserAvatar(
  viewerId: string,
  viewerGlobalRole: string | undefined,
  targetUserId: string,
): Promise<boolean> {
  if (viewerId === targetUserId) return true;
  if (isSystemAdmin(viewerGlobalRole) || isAdmin(viewerGlobalRole)) return true;

  const discoverable = await listDiscoverableWorkspaceIds(viewerId, viewerGlobalRole);
  if (discoverable.length === 0) return false;

  const hit = await prisma.workspace.count({
    where: {
      id: { in: discoverable },
      OR: [{ ownerUserId: targetUserId }, { memberships: { some: { userId: targetUserId } } }],
    },
  });
  return hit > 0;
}

/**
 * Stream bytes for user's current AVATAR link. Caller must have authorized visibility.
 * Same semantics as `GET /api/auth/me/avatar` (Q11.1 `v` must match current `fileId` when present).
 */
export async function streamUserAvatarToResponse(
  res: Response,
  targetUserId: string,
  v: string | undefined,
): Promise<void> {
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { lifecycleStatus: true },
  });
  if (!target || target.lifecycleStatus === 'ANONYMIZED') {
    res.status(404).end();
    return;
  }

  const link = await prisma.storedFileLink.findFirst({
    where: {
      ownerType: StoredFileOwnerType.USER,
      ownerId: targetUserId,
      kind: StoredFileKind.AVATAR,
    },
    orderBy: { createdAt: 'desc' },
    include: {
      file: {
        select: {
          id: true,
          mimeType: true,
          originalFileName: true,
          deletedAt: true,
          updatedAt: true,
          checksumSha256: true,
        },
      },
    },
  });

  if (!link?.file || link.file.deletedAt) {
    res.status(404).end();
    return;
  }

  if (v && v !== link.fileId) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'avatar_version_mismatch' });
    return;
  }

  const inm = res.req.headers['if-none-match'];
  const etag = `"${link.file.checksumSha256}"`;
  if (inm === etag) {
    res.status(304).end();
    return;
  }

  const buf = await getStoredFileBufferById(link.fileId);
  if (!buf) {
    res.status(404).end();
    return;
  }

  res.setHeader('Content-Type', link.file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=3600, stale-while-revalidate=86400');
  res.send(buf);
}
