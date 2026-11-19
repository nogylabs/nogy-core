-- NG-774 — shared draft, published revisions, exclusive edit lease

CREATE TYPE "WikiPageDraftStatus" AS ENUM ('ACTIVE', 'PUBLISHED_RESOLVED', 'DISCARDED');
CREATE TYPE "WikiPagePublishedSource" AS ENUM ('BASELINE_MIGRATION', 'PUBLISH', 'MCP');
CREATE TYPE "WikiPageEditHandoffStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DENIED', 'EXPIRED');

CREATE TABLE "WikiPageDraft" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "contentMarkdown" TEXT NOT NULL DEFAULT '',
    "draftVersion" INTEGER NOT NULL DEFAULT 1,
    "basePublishedVersion" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" "WikiPageDraftStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdByUserId" TEXT NOT NULL,
    "lastEditedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WikiPageDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WikiPageDraft_pageId_key" ON "WikiPageDraft"("pageId");
CREATE INDEX "WikiPageDraft_status_updatedAt_idx" ON "WikiPageDraft"("status", "updatedAt");
CREATE INDEX "WikiPageDraft_lastEditedByUserId_idx" ON "WikiPageDraft"("lastEditedByUserId");

ALTER TABLE "WikiPageDraft" ADD CONSTRAINT "WikiPageDraft_pageId_fkey"
  FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WikiPageDraft" ADD CONSTRAINT "WikiPageDraft_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WikiPageDraft" ADD CONSTRAINT "WikiPageDraft_lastEditedByUserId_fkey"
  FOREIGN KEY ("lastEditedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "WikiPagePublishedRevision" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "contentMarkdown" TEXT NOT NULL,
    "publishedByUserId" TEXT,
    "source" "WikiPagePublishedSource" NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WikiPagePublishedRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WikiPagePublishedRevision_pageId_versionNumber_key"
  ON "WikiPagePublishedRevision"("pageId", "versionNumber");
CREATE INDEX "WikiPagePublishedRevision_pageId_publishedAt_idx"
  ON "WikiPagePublishedRevision"("pageId", "publishedAt");

ALTER TABLE "WikiPagePublishedRevision" ADD CONSTRAINT "WikiPagePublishedRevision_pageId_fkey"
  FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WikiPagePublishedRevision" ADD CONSTRAINT "WikiPagePublishedRevision_publishedByUserId_fkey"
  FOREIGN KEY ("publishedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "WikiPageEditLease" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "holderUserId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "fencingToken" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastHeartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WikiPageEditLease_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WikiPageEditLease_pageId_key" ON "WikiPageEditLease"("pageId");
CREATE INDEX "WikiPageEditLease_expiresAt_idx" ON "WikiPageEditLease"("expiresAt");
CREATE INDEX "WikiPageEditLease_holderUserId_idx" ON "WikiPageEditLease"("holderUserId");

ALTER TABLE "WikiPageEditLease" ADD CONSTRAINT "WikiPageEditLease_pageId_fkey"
  FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WikiPageEditLease" ADD CONSTRAINT "WikiPageEditLease_holderUserId_fkey"
  FOREIGN KEY ("holderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "WikiPageEditHandoffRequest" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "status" "WikiPageEditHandoffStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "WikiPageEditHandoffRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WikiPageEditHandoffRequest_pageId_status_idx"
  ON "WikiPageEditHandoffRequest"("pageId", "status");
CREATE INDEX "WikiPageEditHandoffRequest_requesterUserId_idx"
  ON "WikiPageEditHandoffRequest"("requesterUserId");

ALTER TABLE "WikiPageEditHandoffRequest" ADD CONSTRAINT "WikiPageEditHandoffRequest_pageId_fkey"
  FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WikiPageEditHandoffRequest" ADD CONSTRAINT "WikiPageEditHandoffRequest_requesterUserId_fkey"
  FOREIGN KEY ("requesterUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Idempotent baseline: one published revision per existing page at current versionNumber
INSERT INTO "WikiPagePublishedRevision" (
  "id", "pageId", "versionNumber", "contentMarkdown", "publishedByUserId", "source", "publishedAt"
)
SELECT
  gen_random_uuid()::text,
  p."id",
  p."versionNumber",
  p."contentMarkdown",
  p."updatedByUserId",
  'BASELINE_MIGRATION'::"WikiPagePublishedSource",
  p."updatedAt"
FROM "WikiPage" p
WHERE NOT EXISTS (
  SELECT 1 FROM "WikiPagePublishedRevision" r
  WHERE r."pageId" = p."id" AND r."versionNumber" = p."versionNumber"
);
