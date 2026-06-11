import prisma from '../../../platform/persistence/prisma.js';
import type { ListWikiPageCommentsInput, WikiPageCommentPage } from './wiki-page-comment.types.js';

const EDIT_GRACE_WINDOW_MS = 1000;

const toEditedFlag = (createdAt: Date, updatedAt: Date) =>
  updatedAt.getTime() - createdAt.getTime() > EDIT_GRACE_WINDOW_MS;

const toCommentDto = (comment: {
  id: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; email: string | null; fullName: string | null };
}) => ({
  id: comment.id,
  body: comment.body,
  author: {
    id: comment.author.id,
    name: comment.author.fullName || comment.author.email || 'Unknown',
  },
  createdAt: comment.createdAt,
  updatedAt: comment.updatedAt,
  isEdited: toEditedFlag(comment.createdAt, comment.updatedAt),
});

export const listWikiPageComments = async ({
  wikiPageId,
  cursor,
  limit,
}: ListWikiPageCommentsInput): Promise<WikiPageCommentPage> => {
  const boundedLimit = Math.min(Math.max(limit, 1), 50);

  const totalCount = await prisma.wikiPageComment.count({
    where: { wikiPageId, deletedAt: null },
  });

  const cursorRow = cursor
    ? await prisma.wikiPageComment.findFirst({
        where: {
          id: cursor,
          wikiPageId,
          deletedAt: null,
        },
        select: {
          id: true,
          createdAt: true,
        },
      })
    : null;

  const pageRows = await prisma.wikiPageComment.findMany({
    where: {
      wikiPageId,
      deletedAt: null,
      ...(cursorRow
        ? {
            OR: [
              { createdAt: { lt: cursorRow.createdAt } },
              { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: boundedLimit + 1,
    include: {
      author: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
    },
  });

  const page = pageRows.slice(0, boundedLimit);
  const next = pageRows.length > boundedLimit ? pageRows[boundedLimit] : null;

  return {
    items: page.map(toCommentDto),
    nextCursor: next?.id || null,
    totalCount,
  };
};

export const createWikiPageComment = async ({
  wikiPageId,
  authorId,
  body,
}: {
  wikiPageId: string;
  authorId: string;
  body: string;
}) => {
  const created = await prisma.wikiPageComment.create({
    data: {
      wikiPageId,
      authorId,
      body,
    },
    include: {
      author: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
    },
  });

  return toCommentDto(created);
};

export const updateWikiPageCommentBody = async ({
  id,
  body,
}: {
  id: string;
  body: string;
}) => {
  const updated = await prisma.wikiPageComment.update({
    where: { id },
    data: { body },
    include: {
      author: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
    },
  });

  return toCommentDto(updated);
};

export const softDeleteWikiPageComment = async (id: string) => {
  await prisma.wikiPageComment.update({
    where: { id },
    data: {
      deletedAt: new Date(),
    },
  });
};
