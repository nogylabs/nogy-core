export type ListWikiPageCommentsInput = {
  wikiPageId: string;
  cursor?: string;
  limit: number;
};

export type WikiPageCommentDto = {
  id: string;
  body: string;
  author: {
    id: string;
    name: string;
  };
  createdAt: Date;
  updatedAt: Date;
  isEdited: boolean;
};

export type WikiPageCommentPage = {
  items: WikiPageCommentDto[];
  nextCursor: string | null;
  totalCount: number;
};
