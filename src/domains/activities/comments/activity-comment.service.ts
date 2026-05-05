import prisma from '../../../platform/persistence/prisma.js';
import type { ActivityCommentPage, ListActivityCommentsInput } from './activity-comment.types.js';

const EDIT_GRACE_WINDOW_MS = 1000;

const toEditedFlag = (createdAt: Date, updatedAt: Date) =>
  updatedAt.getTime() - createdAt.getTime() > EDIT_GRACE_WINDOW_MS;

const toCommentDto = (comment: any) => ({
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

export const listActivityComments = async ({
  activityId,
  cursor,
  limit,
}: ListActivityCommentsInput): Promise<ActivityCommentPage> => {
  const boundedLimit = Math.min(Math.max(limit, 1), 50);

  const cursorRow = cursor
    ? await prisma.activityComment.findFirst({
        where: {
          id: cursor,
          activityId,
          deletedAt: null,
        },
        select: {
          id: true,
          createdAt: true,
        },
      })
    : null;

  const pageRows = await prisma.activityComment.findMany({
    where: {
      activityId,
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
  };
};

export const createActivityComment = async ({
  activityId,
  authorId,
  body,
}: {
  activityId: string;
  authorId: string;
  body: string;
}) => {
  const created = await prisma.activityComment.create({
    data: {
      activityId,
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

export const updateActivityCommentBody = async ({
  id,
  body,
}: {
  id: string;
  body: string;
}) => {
  const updated = await prisma.activityComment.update({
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

export const softDeleteActivityComment = async (id: string) => {
  await prisma.activityComment.update({
    where: { id },
    data: {
      deletedAt: new Date(),
    },
  });
};
