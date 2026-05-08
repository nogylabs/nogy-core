-- NG-078: saved filters (saved views)

-- CreateEnum
CREATE TYPE "SavedFilterVisibility" AS ENUM ('PRIVATE', 'SHARED', 'ALL_USERS');

-- CreateTable
CREATE TABLE "SavedFilter" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "description" TEXT,
    "visibility" "SavedFilterVisibility" NOT NULL DEFAULT 'PRIVATE',
    "queryJson" JSONB NOT NULL,
    "canonicalUrl" TEXT NOT NULL,
    "columnsJson" JSONB,
    "selectedFields" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedFilter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedFilterShare" (
    "id" TEXT NOT NULL,
    "savedFilterId" TEXT NOT NULL,
    "sharedWithUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SavedFilterShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilter_slug_key" ON "SavedFilter"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilter_ownerUserId_name_key" ON "SavedFilter"("ownerUserId", "name");

-- CreateIndex
CREATE INDEX "SavedFilter_ownerUserId_updatedAt_idx" ON "SavedFilter"("ownerUserId", "updatedAt");

-- CreateIndex
CREATE INDEX "SavedFilter_visibility_updatedAt_idx" ON "SavedFilter"("visibility", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilterShare_savedFilterId_sharedWithUserId_key" ON "SavedFilterShare"("savedFilterId", "sharedWithUserId");

-- CreateIndex
CREATE INDEX "SavedFilterShare_sharedWithUserId_idx" ON "SavedFilterShare"("sharedWithUserId");

-- CreateIndex
CREATE INDEX "SavedFilterShare_savedFilterId_idx" ON "SavedFilterShare"("savedFilterId");

-- AddForeignKey
ALTER TABLE "SavedFilter" ADD CONSTRAINT "SavedFilter_ownerUserId_fkey"
FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedFilterShare" ADD CONSTRAINT "SavedFilterShare_savedFilterId_fkey"
FOREIGN KEY ("savedFilterId") REFERENCES "SavedFilter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedFilterShare" ADD CONSTRAINT "SavedFilterShare_sharedWithUserId_fkey"
FOREIGN KEY ("sharedWithUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

