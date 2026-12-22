import type { WhiteboardDocumentV1 } from '../services/whiteboard-document.schema.js';

export type WhiteboardUserLiteDto = {
  id: string;
  email: string | null;
  fullName: string | null;
};

export type WhiteboardListItemDto = {
  canonicalPath: string;
  id: string;
  workspaceId: string;
  title: string;
  description: string | null;
  elementCount: number;
  versionNumber: number;
  createdAt: string;
  updatedAt: string;
  createdBy: WhiteboardUserLiteDto | null;
  updatedBy: WhiteboardUserLiteDto | null;
  archivedAt?: string | null;
};

export type WhiteboardDetailDto = WhiteboardListItemDto & {
  documentJson: WhiteboardDocumentV1;
};

export type WhiteboardListResponseDto = {
  items: WhiteboardListItemDto[];
  page: number;
  pageSize: number;
  total: number;
};
