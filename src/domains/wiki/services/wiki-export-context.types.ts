import type { BacklinkItemDto } from '../../relationships/relationship.types.js';
import type { WikiAttachmentListItem } from '../wiki-attachment.types.js';
import type { WikiPageDto } from '../wiki.types.js';

export type WikiPdfChildPage = {
  id: string;
  title: string;
  updatedAt: string;
};

export type WikiPdfExportContext = {
  page: WikiPageDto;
  workspace: { id: string; name: string };
  markdown: string;
  childPages: WikiPdfChildPage[];
  attachments: WikiAttachmentListItem[];
  activityLinks: BacklinkItemDto[];
};
