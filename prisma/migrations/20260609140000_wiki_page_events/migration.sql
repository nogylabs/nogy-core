-- NG-721 P7-HIST: wiki page history events
CREATE TYPE "WikiPageEventType" AS ENUM (
    'PAGE_CREATED',
    'PAGE_UPDATED',
    'PAGE_RENAMED',
    'PARENT_CHANGED',
    'LINK_ADDED',
    'LINK_REMOVED'
);

CREATE TABLE "WikiPageEvent" (
    "id" TEXT NOT NULL,
    "wikiPageId" TEXT NOT NULL,
    "type" "WikiPageEventType" NOT NULL,
    "actorId" TEXT,
    "fieldKey" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WikiPageEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WikiPageEvent_wikiPageId_createdAt_idx" ON "WikiPageEvent"("wikiPageId", "createdAt");
CREATE INDEX "WikiPageEvent_type_createdAt_idx" ON "WikiPageEvent"("type", "createdAt");
CREATE INDEX "WikiPageEvent_actorId_idx" ON "WikiPageEvent"("actorId");

ALTER TABLE "WikiPageEvent" ADD CONSTRAINT "WikiPageEvent_wikiPageId_fkey" FOREIGN KEY ("wikiPageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WikiPageEvent" ADD CONSTRAINT "WikiPageEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
