-- NG-721 P5: page-level wiki comments + COMMENT_WIKI permission catalog row
CREATE TABLE "WikiPageComment" (
    "id" TEXT NOT NULL,
    "wikiPageId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "WikiPageComment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WikiPageComment_wikiPageId_createdAt_idx" ON "WikiPageComment"("wikiPageId", "createdAt");

ALTER TABLE "WikiPageComment" ADD CONSTRAINT "WikiPageComment_wikiPageId_fkey" FOREIGN KEY ("wikiPageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WikiPageComment" ADD CONSTRAINT "WikiPageComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "label", "category", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'COMMENT_WIKI', 'Comment', 'wiki', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Permission" WHERE "code" = 'COMMENT_WIKI');
