/**
 * NGB-020 — embedded user shape for assignee / reporter / members / pickers.
 * Keep in sync with `nogira-context/execution/bugs/ngb-020-*.md`.
 */
export type UserLiteDto = {
  id: string;
  email: string;
  fullName: string | null;
  avatarFileId: string | null;
  avatarVersion: string | null;
  avatarUpdatedAt: string | null;
  /** Same-origin URL for `<img src>`; requires Bearer on fetch if used as blob alternative. */
  avatarUrl: string | null;
};

export type UserLiteCore = {
  id: string;
  email: string;
  fullName: string | null;
};

export type AvatarMeta = {
  fileId: string;
  updatedAt: Date;
  checksumSha256: string;
  mimeType: string | null;
};
