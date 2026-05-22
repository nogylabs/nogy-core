-- NG-511: WikiSpace + WikiPage; storage enums for wiki attachments (NGF-043)

-- AlterEnum
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'WIKI_PAGE';
ALTER TYPE "StoredFileKind" ADD VALUE 'WIKI_ATTACHMENT';

-- CreateTable
CREATE TABLE "WikiSpace" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "WikiSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WikiPage" (
    "id" TEXT NOT NULL,
    "wikiSpaceId" TEXT NOT NULL,
    "parentPageId" TEXT,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contentMarkdown" TEXT NOT NULL DEFAULT '',
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "WikiPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WikiSpace_workspaceId_isDefault_idx" ON "WikiSpace"("workspaceId", "isDefault");
CREATE INDEX "WikiSpace_deletedAt_idx" ON "WikiSpace"("deletedAt");
CREATE UNIQUE INDEX "WikiSpace_workspaceId_slug_key" ON "WikiSpace"("workspaceId", "slug");

-- CreateIndex
CREATE INDEX "WikiPage_wikiSpaceId_parentPageId_sortOrder_idx" ON "WikiPage"("wikiSpaceId", "parentPageId", "sortOrder");
CREATE INDEX "WikiPage_parentPageId_idx" ON "WikiPage"("parentPageId");
CREATE INDEX "WikiPage_deletedAt_idx" ON "WikiPage"("deletedAt");
CREATE UNIQUE INDEX "WikiPage_wikiSpaceId_slug_key" ON "WikiPage"("wikiSpaceId", "slug");

-- AddForeignKey
ALTER TABLE "WikiSpace" ADD CONSTRAINT "WikiSpace_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_wikiSpaceId_fkey" FOREIGN KEY ("wikiSpaceId") REFERENCES "WikiSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_parentPageId_fkey" FOREIGN KEY ("parentPageId") REFERENCES "WikiPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
