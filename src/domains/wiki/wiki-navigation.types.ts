/** NG-734-P17 — branch / ancestor navigation DTOs (lazy wiki hierarchy). */

export type WikiNavBranchItemDto = {
  canonicalPath?: string;
  id: string;
  parentId: string | null;
  title: string;
  slug: string;
  hasChildren: boolean;
  sortOrder: number;
  versionNumber: number;
  updatedAt: string;
};

export type WikiNavBranchResponseDto = {
  items: WikiNavBranchItemDto[];
  nextCursor: string | null;
  prevCursor: string | null;
};

export type WikiNavAncestorItemDto = {
  canonicalPath?: string;
  id: string;
  parentId: string | null;
  title: string;
  slug: string;
  sortOrder: number;
};

export type WikiNavAncestorsResponseDto = {
  items: WikiNavAncestorItemDto[];
};

export type WikiNavCursorPayload = {
  sortOrder: number;
  title: string;
  id: string;
};

export const WIKI_NAV_DEFAULT_LIMIT = 50;
export const WIKI_NAV_MAX_LIMIT = 200;
export const WIKI_NAV_MAX_ANCESTOR_DEPTH = 64;
