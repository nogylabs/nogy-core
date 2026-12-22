import prisma from '../../../platform/persistence/prisma.js';
import { buildPrefixTsQueryInput } from '../shared/build-prefix-tsquery.js';
import { FTS_TEXT_CONFIG } from '../shared/search-fts-config.js';

export type ActivityFtsFilterArgs = {
  workspaceIds: string[];
  q: string;
  assigneeIds?: string[];
  reporterIds?: string[];
  typeKeys?: string[];
  statusKeys?: string[];
  excludeIds?: string[];
  parentIdIsNull?: boolean;
};

function activityFtsVectorExpr(alias: string): string {
  return `(
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(${alias}."key", '')), 'A') ||
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(${alias}."summary", '')), 'A') ||
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(${alias}."descriptionSearchExcerpt", '')), 'B')
  )`;
}

function buildActivityFtsWhereSql(
  args: ActivityFtsFilterArgs,
  startParamIndex: number,
): { sql: string; params: unknown[]; nextIndex: number } {
  const params: unknown[] = [];
  let i = startParamIndex;
  const parts: string[] = [];

  if (args.workspaceIds.length === 0) {
    return { sql: 'FALSE', params, nextIndex: i };
  }

  parts.push(`a."workspaceId"::text = ANY($${i}::text[])`);
  params.push(args.workspaceIds);
  i += 1;

  const q = args.q.trim();
  const prefixQ = buildPrefixTsQueryInput(q);
  // NG-746 PR2: plainto (full tokens) OR prefix tsquery OR key ILIKE/trgm
  if (prefixQ) {
    parts.push(`(
      ${activityFtsVectorExpr('a')} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $${i})
      OR ${activityFtsVectorExpr('a')} @@ to_tsquery('${FTS_TEXT_CONFIG}', $${i + 1})
      OR a."key" ILIKE $${i + 2}
      OR a."key" % $${i + 3}
    )`);
    params.push(q, prefixQ, `%${q}%`, q);
    i += 4;
  } else {
    parts.push(`(
      ${activityFtsVectorExpr('a')} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $${i})
      OR a."key" ILIKE $${i + 1}
      OR a."key" % $${i + 2}
    )`);
    params.push(q, `%${q}%`, q);
    i += 3;
  }

  if (args.assigneeIds && args.assigneeIds.length > 0) {
    parts.push(`a."assigneeId"::text = ANY($${i}::text[])`);
    params.push(args.assigneeIds);
    i += 1;
  }

  if (args.reporterIds && args.reporterIds.length > 0) {
    parts.push(`a."reporterId"::text = ANY($${i}::text[])`);
    params.push(args.reporterIds);
    i += 1;
  }

  if (args.typeKeys && args.typeKeys.length > 0) {
    parts.push(`EXISTS (
      SELECT 1 FROM "ActivityType" at
      WHERE at."id" = a."activityTypeId" AND at."key" = ANY($${i}::text[])
    )`);
    params.push(args.typeKeys);
    i += 1;
  }

  if (args.statusKeys && args.statusKeys.length > 0) {
    parts.push(`EXISTS (
      SELECT 1 FROM "ActivityStatus" ast
      WHERE ast."id" = a."currentStatusId" AND ast."key" = ANY($${i}::text[])
    )`);
    params.push(args.statusKeys);
    i += 1;
  }

  if (args.excludeIds && args.excludeIds.length > 0) {
    parts.push(`NOT (a."id"::text = ANY($${i}::text[]))`);
    params.push(args.excludeIds);
    i += 1;
  }

  if (args.parentIdIsNull) {
    parts.push(`a."parentId" IS NULL`);
  }

  parts.push(`a."archivedAt" IS NULL`);

  return { sql: parts.join(' AND '), params, nextIndex: i };
}

export async function queryActivityIdsWithFts(
  args: ActivityFtsFilterArgs,
  opts: { skip: number; take: number },
): Promise<{ ids: string[]; totalCount: number }> {
  const q = args.q.trim();
  if (!q || args.workspaceIds.length === 0) {
    return { ids: [], totalCount: 0 };
  }

  const { sql: whereSql, params, nextIndex } = buildActivityFtsWhereSql(args, 1);
  const rankExpr = activityFtsVectorExpr('a');
  const skipParam = nextIndex;
  const takeParam = nextIndex + 1;

  const countRows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
    `SELECT COUNT(*)::bigint AS count FROM "Activity" a WHERE ${whereSql}`,
    ...params,
  );
  const totalCount = Number(countRows[0]?.count ?? 0);

  const idRows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT a."id"
     FROM "Activity" a
     WHERE ${whereSql}
     ORDER BY
       CASE WHEN a."key" ILIKE $${skipParam + 2} OR a."key" % $${skipParam + 3} THEN 0 ELSE 1 END,
       ts_rank(${rankExpr}, plainto_tsquery('${FTS_TEXT_CONFIG}', $${skipParam + 4})) DESC,
       a."updatedAt" DESC,
       a."id" DESC
     OFFSET $${skipParam} LIMIT $${takeParam}`,
    ...params,
    opts.skip,
    opts.take,
    `${q}%`,
    q,
    q,
  );

  return { ids: idRows.map((r) => r.id), totalCount };
}

export async function queryActivityIdsWithFtsInWorkspace(
  workspaceId: string,
  q: string,
  opts?: { excludeIds?: string[]; limit?: number },
): Promise<string[]> {
  const result = await queryActivityIdsWithFts(
    {
      workspaceIds: [workspaceId],
      q,
      excludeIds: opts?.excludeIds,
    },
    { skip: 0, take: opts?.limit ?? 5000 },
  );
  return result.ids;
}

export type WikiFtsResultItem = {
  routeCode: string;
  workspaceSlug: string;
  id: string;
  title: string;
  slug: string;
  contentMarkdown: string;
  searchExcerptPlain: string;
};

export async function queryWikiPagesWithFts(
  wikiSpaceId: string,
  q: string,
  limit: number,
): Promise<WikiFtsResultItem[]> {
  const trimmed = q.trim();
  if (trimmed.length < 2) return [];

  const vectorExpr = `(
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."title", '')), 'A') ||
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."searchExcerptPlain", '')), 'B')
  )`;
  const prefixQ = buildPrefixTsQueryInput(trimmed);

  if (prefixQ) {
    return prisma.$queryRawUnsafe<WikiFtsResultItem[]>(
      `SELECT wp."id", wp."title", wp."slug", wp."contentMarkdown", wp."searchExcerptPlain",
              wp."routeCode", w."slug" AS "workspaceSlug"
       FROM "WikiPage" wp
       INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
       INNER JOIN "Workspace" w ON w."id" = ws."workspaceId"
       WHERE wp."wikiSpaceId"::text = $1
         AND wp."archivedAt" IS NULL
         AND (
           ${vectorExpr} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $2)
           OR ${vectorExpr} @@ to_tsquery('${FTS_TEXT_CONFIG}', $3)
           OR wp."title" ILIKE $4
         )
       ORDER BY
         CASE WHEN wp."title" ILIKE $5 THEN 0 ELSE 1 END,
         ts_rank(${vectorExpr}, plainto_tsquery('${FTS_TEXT_CONFIG}', $2)) DESC,
         wp."title" ASC
       LIMIT $6`,
      wikiSpaceId,
      trimmed,
      prefixQ,
      `%${trimmed}%`,
      `%${trimmed}%`,
      limit,
    );
  }

  return prisma.$queryRawUnsafe<WikiFtsResultItem[]>(
    `SELECT wp."id", wp."title", wp."slug", wp."contentMarkdown", wp."searchExcerptPlain",
            wp."routeCode", w."slug" AS "workspaceSlug"
     FROM "WikiPage" wp
     INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
     INNER JOIN "Workspace" w ON w."id" = ws."workspaceId"
     WHERE wp."wikiSpaceId"::text = $1
       AND wp."archivedAt" IS NULL
       AND (
         ${vectorExpr} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $2)
         OR wp."title" ILIKE $3
       )
     ORDER BY
       CASE WHEN wp."title" ILIKE $4 THEN 0 ELSE 1 END,
       ts_rank(${vectorExpr}, plainto_tsquery('${FTS_TEXT_CONFIG}', $2)) DESC,
       wp."title" ASC
     LIMIT $5`,
    wikiSpaceId,
    trimmed,
    `%${trimmed}%`,
    `%${trimmed}%`,
    limit,
  );
}

export type WikiGlobalFtsResultItem = WikiFtsResultItem & {
  workspaceId: string;
  workspaceName: string;
};

/** NG-605-P2: cross-workspace wiki FTS (discoverable workspace ids). */
export async function queryWikiPagesGlobalWithFts(
  workspaceIds: string[],
  q: string,
  limit: number,
): Promise<WikiGlobalFtsResultItem[]> {
  const trimmed = q.trim();
  if (trimmed.length < 2 || workspaceIds.length === 0) return [];

  const vectorExpr = `(
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."title", '')), 'A') ||
    setweight(to_tsvector('${FTS_TEXT_CONFIG}', coalesce(wp."searchExcerptPlain", '')), 'B')
  )`;
  const prefixQ = buildPrefixTsQueryInput(trimmed);

  if (prefixQ) {
    return prisma.$queryRawUnsafe<WikiGlobalFtsResultItem[]>(
      `SELECT wp."id", wp."title", wp."slug", wp."contentMarkdown", wp."searchExcerptPlain",
              wp."routeCode", w."slug" AS "workspaceSlug", ws."workspaceId", w."name" AS "workspaceName"
       FROM "WikiPage" wp
       INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
       INNER JOIN "Workspace" w ON w."id" = ws."workspaceId"
       WHERE ws."workspaceId"::text = ANY($1::text[])
         AND ws."deletedAt" IS NULL
         AND wp."archivedAt" IS NULL
         AND (
           ${vectorExpr} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $2)
           OR ${vectorExpr} @@ to_tsquery('${FTS_TEXT_CONFIG}', $3)
           OR wp."title" ILIKE $4
         )
       ORDER BY
         CASE WHEN wp."title" ILIKE $5 THEN 0 ELSE 1 END,
         ts_rank(${vectorExpr}, plainto_tsquery('${FTS_TEXT_CONFIG}', $2)) DESC,
         wp."title" ASC
       LIMIT $6`,
      workspaceIds,
      trimmed,
      prefixQ,
      `%${trimmed}%`,
      `%${trimmed}%`,
      limit,
    );
  }

  return prisma.$queryRawUnsafe<WikiGlobalFtsResultItem[]>(
    `SELECT wp."id", wp."title", wp."slug", wp."contentMarkdown", wp."searchExcerptPlain",
            wp."routeCode", w."slug" AS "workspaceSlug", ws."workspaceId", w."name" AS "workspaceName"
     FROM "WikiPage" wp
     INNER JOIN "WikiSpace" ws ON ws."id" = wp."wikiSpaceId"
     INNER JOIN "Workspace" w ON w."id" = ws."workspaceId"
     WHERE ws."workspaceId"::text = ANY($1::text[])
       AND ws."deletedAt" IS NULL
       AND wp."archivedAt" IS NULL
       AND (
         ${vectorExpr} @@ plainto_tsquery('${FTS_TEXT_CONFIG}', $2)
         OR wp."title" ILIKE $3
       )
     ORDER BY
       CASE WHEN wp."title" ILIKE $4 THEN 0 ELSE 1 END,
       ts_rank(${vectorExpr}, plainto_tsquery('${FTS_TEXT_CONFIG}', $2)) DESC,
       wp."title" ASC
     LIMIT $5`,
    workspaceIds,
    trimmed,
    `%${trimmed}%`,
    `%${trimmed}%`,
    limit,
  );
}
