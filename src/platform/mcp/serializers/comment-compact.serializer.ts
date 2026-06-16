export type CommentCompactSummary = {
  id: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
};

export function toCommentCompactSummary(comment: {
  id: string;
  body: string;
  createdAt: Date | string;
  author: { id: string; name: string };
}): CommentCompactSummary {
  return {
    id: comment.id,
    body: comment.body,
    authorId: comment.author.id,
    authorName: comment.author.name,
    createdAt: comment.createdAt instanceof Date ? comment.createdAt.toISOString() : String(comment.createdAt),
  };
}
