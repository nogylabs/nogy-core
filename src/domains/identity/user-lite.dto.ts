import type { UserLifecycleStatus } from '@prisma/client';
import {
  formatDeletedUserDisplayName,
  isDeletedUserDisplayName,
} from './services/user-lifecycle.constants.js';

/**
 * NGB-020 — embedded user shape for assignee / reporter / members / pickers.
 * NG-708 — lifecycle-aware display for anonymized actors.
 * NGDEV-369-P7 — `Deleted u-XXXXXX` + no avatar for anonymized.
 */
export type UserLiteDto = {
  id: string;
  email: string | null;
  fullName: string | null;
  lifecycleStatus?: UserLifecycleStatus;
  avatarFileId: string | null;
  avatarVersion: string | null;
  avatarUpdatedAt: string | null;
  /** Same-origin URL for `<img src>`; requires Bearer on fetch if used as blob alternative. */
  avatarUrl: string | null;
};

export type UserLiteCore = {
  id: string;
  email: string | null;
  fullName: string | null;
  lifecycleStatus?: UserLifecycleStatus;
};

export type AvatarMeta = {
  fileId: string;
  updatedAt: Date;
  checksumSha256: string;
  mimeType: string | null;
};

/** Prisma select fragment for user-lite enrichment (NG-708). */
export const USER_LITE_DB_SELECT = {
  id: true,
  email: true,
  fullName: true,
  lifecycleStatus: true,
} as const;

export function applyUserLiteDisplay(user: UserLiteCore): UserLiteCore {
  if (user.lifecycleStatus === 'ANONYMIZED' || isDeletedUserDisplayName(user.fullName)) {
    return {
      ...user,
      email: null,
      fullName: formatDeletedUserDisplayName(user.id),
      lifecycleStatus: user.lifecycleStatus ?? 'ANONYMIZED',
    };
  }
  return user;
}

export function isAnonymizedUser(user: Pick<UserLiteCore, 'lifecycleStatus' | 'fullName'>): boolean {
  return user.lifecycleStatus === 'ANONYMIZED' || isDeletedUserDisplayName(user.fullName);
}
