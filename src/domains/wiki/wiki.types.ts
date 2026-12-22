export type WikiTreeNodeDto = {
  canonicalPath?: string;
  id: string;
  title: string;
  slug: string;
  sortOrder: number;
  versionNumber: number;
  updatedAt: string;
  children: WikiTreeNodeDto[];
};

export type WikiPageDto = {
  canonicalPath?: string;
  id: string;
  wikiSpaceId: string;
  workspaceId: string;
  parentPageId: string | null;
  title: string;
  slug: string;
  contentMarkdown: string;
  versionNumber: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  createdBy: WikiUserLiteDto;
  updatedBy: WikiUserLiteDto;
  archivedAt?: string | null;
};

export type WikiUserLiteDto = {
  id: string;
  email: string | null;
  fullName: string | null;
};

export type WikiReorderItem = {
  id: string;
  sortOrder: number;
  parentPageId?: string | null;
};
