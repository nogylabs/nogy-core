export type ListActivityCommentsInput = {
  activityId: string;
  cursor?: string;
  limit: number;
};

export type ActivityCommentDto = {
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

export type ActivityCommentPage = {
  items: ActivityCommentDto[];
  nextCursor: string | null;
};
