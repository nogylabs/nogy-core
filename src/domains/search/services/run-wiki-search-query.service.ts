import { wikiPagePath } from '../../../platform/routing/canonical-path.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { FTS_TEXT_CONFIG } from '../shared/search-fts-config.js';
import { buildPrefixTsQueryInput } from '../shared/build-prefix-tsquery.js';
import {
  encodeKnowledgeCursor,
  ilikeContainsPattern,
  type KnowledgeCursor,
  type KnowledgeSortBy,
  type KnowledgeSortOrder,
} from '../shared/knowledge-search-params.js';

export type WikiSearchFeedItem = {
  pageId: string;
  canonicalPath: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  snippet: string | null;
  workspace: { id: string; name: string; slug: string };
};

type WikiFeedRow = {
  id: string;
  routeCode: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  searchExcerptPlain: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
};

const vectorExpr = Prisma.raw(`(
  setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."title", '')), 'A') ||
  setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."searchExcerptPlain", '')), 'B')
)`);

function snippetFor(excerpt: string, title: string, q: string): string | null {
  const source = excerpt.trim() || title;
  if (!source) return null;
  const idx = source.toLowerCase().indexOf(q.toLowerCase());
  const start = idx < 0 ? 0 : Math.max(0, idx - 40);
  const slice = source.slice(start, start + 160).trim();
  return `${start > 0 ? '…' : ''}${slice}`;
}

function dateKeyset(sortBy: KnowledgeSortBy, sortOrder: KnowledgeSortOrder, cursor: KnowledgeCursor) {
  if (cursor.sortBy !== sortBy) return Prisma.empty;
  const date = new Date(cursor.value);
  const column = sortBy === 'createdAt' ? Prisma.raw('wp."createdAt"') : Prisma.raw('wp."updatedAt"');
  const op = sortOrder === 'desc' ? Prisma.raw('<') : Prisma.raw('>');
  return Prisma.sql`AND (${column} ${op} ${date} OR (${column} = ${date} AND wp."id" ${op} ${cursor.id}))`;
}

function orderSql(sortBy: KnowledgeSortBy, sortOrder: KnowledgeSortOrder) {
  if (sortBy === 'createdAt' && sortOrder === 'asc') return Prisma.sql`ORDER BY wp."createdAt" ASC, wp."id" ASC`;
  if (sortBy === 'createdAt') return Prisma.sql`ORDER BY wp."createdAt" DESC, wp."id" DESC`;
  if (sortOrder === 'asc') return Prisma.sql`ORDER BY wp."updatedAt" ASC, wp."id" ASC`;
  return Prisma.sql`ORDER BY wp."updatedAt" DESC, wp."id" DESC`;
}

function textMatch(q: string) {
  if (!q) return Prisma.empty;
  // NG-746 PR2: prefix tsquery on indexed wiki fields (+ title ILIKE).
  const prefixQ = buildPrefixTsQueryInput(q);
  if (prefixQ) {
    return Prisma.sql`AND (
      ${vectorExpr} @@ plainto_tsquery(${FTS_TEXT_CONFIG}::regconfig, ${q})
      OR ${vectorExpr} @@ to_tsquery(${FTS_TEXT_CONFIG}::regconfig, ${prefixQ})
      OR wp."title" ILIKE ${ilikeContainsPattern(q)} ESCAPE '\\'
    )`;
  }
  return Prisma.sql`AND (
    ${vectorExpr} @@ plainto_tsquery(${FTS_TEXT_CONFIG}::regconfig, ${q})
    OR wp."title" ILIKE ${ilikeContainsPattern(q)} ESCAPE '\\'
  )`;
}

function baseWhere(workspaceIds: string[], q: string, cursor: KnowledgeCursor | null, sortBy: KnowledgeSortBy, sortOrder: KnowledgeSortOrder) {
  const keyset = cursor ? dateKeyset(sortBy, sortOrder, cursor) : Prisma.empty;
  return Prisma.sql`
    ws."workspaceId"::text = ANY(${workspaceIds}::text[])
    AND ws."deletedAt" IS NULL
    AND wp."archivedAt" IS NULL
    ${textMatch(q)}
    ${keyset}
  `;
}

export async function runWikiSearchQuery(args: {
  workspaceIds: string[];
  q: string;
  pageSize: number;
  sortBy: KnowledgeSortBy;
  sortOrder: KnowledgeSortOrder;
  cursor: KnowledgeCursor | null;
}): Promise<{ items: WikiSearchFeedItem[]; totalCount: number; nextCursor: string | null }> {
  if (args.workspaceIds.length === 0) return { items: [], totalCount: 0, nextCursor: null };

  const where = baseWhere(args.workspaceIds, args.q, args.cursor, args.sortBy, args.sortOrder);
  const countWhere = baseWhere(args.workspaceIds, args.q, null, args.sortBy, args.sortOrder);

  const [countRows, rows] = await Promise.all([
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM "WikiPage" wp
      INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
      WHERE ${countWhere}
    `,
    prisma.$queryRaw<WikiFeedRow[]>`
      SELECT wp."id", wp."title", wp."routeCode", wp."createdAt", wp."updatedAt", wp."searchExcerptPlain",
             ws."workspaceId", w."name" AS "workspaceName", w."slug" AS "workspaceSlug"
      FROM "WikiPage" wp
      INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
      INNER JOIN "Workspace" w ON w."id" = ws."workspaceId"
      WHERE ${where}
      ${orderSql(args.sortBy, args.sortOrder)}
      LIMIT ${args.pageSize + 1}
    `,
  ]);

  const totalCount = Number(countRows[0]?.count ?? 0);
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
      pageId: row.id,
      canonicalPath: wikiPagePath(row.workspaceSlug, row.title, row.routeCode),
      title: row.title,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      snippet: args.q ? snippetFor(row.searchExcerptPlain ?? '', row.title, args.q) : null,
      workspace: { id: row.workspaceId, name: row.workspaceName, slug: row.workspaceSlug },
    })),
  };
}
