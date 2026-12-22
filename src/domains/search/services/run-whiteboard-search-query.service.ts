import { whiteboardPath } from '../../../platform/routing/canonical-path.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { countDocumentElements } from '../../whiteboards/services/whiteboard-document.schema.js';
import {
  encodeKnowledgeCursor,
  type KnowledgeCursor,
  type KnowledgeSortBy,
  type KnowledgeSortOrder,
} from '../shared/knowledge-search-params.js';

export type WhiteboardSearchFeedItem = {
  id: string;
  canonicalPath: string;
  title: string;
  description: string | null;
  elementCount: number;
  createdAt: string;
  updatedAt: string;
  workspace: { id: string; name: string; slug: string };
};

function keysetWhere(
  sortBy: KnowledgeSortBy,
  sortOrder: KnowledgeSortOrder,
  cursor: KnowledgeCursor | null,
): Prisma.WhiteboardWhereInput | undefined {
  if (!cursor || cursor.sortBy !== sortBy) return undefined;
  const date = new Date(cursor.value);
  const op = sortOrder === 'desc' ? 'lt' : 'gt';
  return {
    OR: [
      { [sortBy]: { [op]: date } },
      { [sortBy]: date, id: { [op]: cursor.id } },
    ],
  };
}

/**
 * NG-746 Q746.1 A — Whiteboard text matching stays Prisma `contains` (temporary exception).
 * Shares the knowledge search HTTP contract (workspace scope, cursor, pageSize) with wiki/activity feeds.
 * Do not invent a parallel whiteboard FTS path here until a dedicated plan replaces this adapter.
 */
export async function runWhiteboardSearchQuery(args: {
  workspaceIds: string[];
  q: string;
  pageSize: number;
  sortBy: KnowledgeSortBy;
  sortOrder: KnowledgeSortOrder;
  cursor: KnowledgeCursor | null;
}): Promise<{ items: WhiteboardSearchFeedItem[]; totalCount: number; nextCursor: string | null }> {
  if (args.workspaceIds.length === 0) return { items: [], totalCount: 0, nextCursor: null };

  // Temporary matcher exception (not Activity/Wiki FTS).
  const text: Prisma.WhiteboardWhereInput | undefined = args.q
    ? {
        OR: [
          { title: { contains: args.q, mode: 'insensitive' } },
          { description: { contains: args.q, mode: 'insensitive' } },
        ],
      }
    : undefined;
  const keyset = keysetWhere(args.sortBy, args.sortOrder, args.cursor);
  const filters = [text, keyset].filter(Boolean) as Prisma.WhiteboardWhereInput[];
  const where: Prisma.WhiteboardWhereInput = {
    archivedAt: null,
    workspaceId: { in: args.workspaceIds },
    ...(filters.length ? { AND: filters } : {}),
  };
  const countWhere: Prisma.WhiteboardWhereInput = {
    archivedAt: null,
    workspaceId: { in: args.workspaceIds },
    ...(text ? { AND: [text] } : {}),
  };

  const [totalCount, rows] = await Promise.all([
    prisma.whiteboard.count({ where: countWhere }),
    prisma.whiteboard.findMany({
      where,
      orderBy: [{ [args.sortBy]: args.sortOrder }, { id: args.sortOrder }],
      take: args.pageSize + 1,
      select: {
        id: true,
        routeCode: true,
        title: true,
        description: true,
        documentJson: true,
        createdAt: true,
        updatedAt: true,
        workspace: { select: { id: true, name: true, slug: true } },
      },
    }),
  ]);

  const hasMore = rows.length > args.pageSize;
  const page = hasMore ? rows.slice(0, args.pageSize) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last
    ? encodeKnowledgeCursor({
        sortBy: args.sortBy,
        value: (args.sortBy === 'createdAt' ? last.createdAt : last.updatedAt).toISOString(),
        id: last.id,
      })
    : null;

  return {
    totalCount,
    nextCursor,
    items: page.map((row) => ({
      id: row.id,
      canonicalPath: whiteboardPath(row.workspace.slug, row.title, row.routeCode),
      title: row.title,
      description: row.description,
      elementCount: countDocumentElements(row.documentJson),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      workspace: {
        id: row.workspace.id,
        name: row.workspace.name,
        slug: row.workspace.slug,
      },
    })),
  };
}
