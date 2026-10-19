-- NG-605-P1: Postgres FTS + pg_trgm search (expression GIN indexes; no stored tsvector column)

CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "descriptionSearchExcerpt" TEXT;

ALTER TABLE "WikiPage" ADD COLUMN IF NOT EXISTS "searchExcerptPlain" TEXT NOT NULL DEFAULT '';

CREATE INDEX "Activity_fts_gin" ON "Activity" USING GIN (
  (
    setweight(to_tsvector('simple', coalesce("key", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("summary", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("descriptionSearchExcerpt", '')), 'B')
  )
);

CREATE INDEX "Activity_key_trgm_gin" ON "Activity" USING GIN ("key" gin_trgm_ops);

CREATE INDEX "WikiPage_fts_gin" ON "WikiPage" USING GIN (
  (
    setweight(to_tsvector('simple', coalesce("title", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("searchExcerptPlain", '')), 'B')
  )
);
