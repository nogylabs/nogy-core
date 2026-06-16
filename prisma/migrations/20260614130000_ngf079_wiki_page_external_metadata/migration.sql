-- NGF-079 / NG-722 — create-only external metadata for MCP wiki page idempotency
ALTER TABLE "WikiPage" ADD COLUMN "externalSource" TEXT;
ALTER TABLE "WikiPage" ADD COLUMN "externalRequestId" TEXT;

CREATE INDEX "WikiPage_wikiSpaceId_externalSource_externalRequestId_idx"
  ON "WikiPage"("wikiSpaceId", "externalSource", "externalRequestId");

CREATE UNIQUE INDEX "WikiPage_wiki_space_external_idempotency_key"
  ON "WikiPage"("wikiSpaceId", "externalSource", "externalRequestId")
  WHERE "externalSource" IS NOT NULL AND "externalRequestId" IS NOT NULL;
