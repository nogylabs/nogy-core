-- CreateEnum
CREATE TYPE "StoredFileOwnerType" AS ENUM ('ACTIVITY', 'USER', 'WORKSPACE');

-- CreateEnum
CREATE TYPE "StoredFileKind" AS ENUM ('ATTACHMENT', 'AVATAR', 'LOGO');

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksumSha256" TEXT,
    "ownerType" "StoredFileOwnerType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFileLink" (
    "id" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "ownerType" "StoredFileOwnerType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "StoredFileKind" NOT NULL,
    "position" INTEGER,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredFileLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_storageKey_key" ON "StoredFile"("storageKey");

-- CreateIndex
CREATE INDEX "StoredFile_ownerType_ownerId_idx" ON "StoredFile"("ownerType", "ownerId");

-- CreateIndex
CREATE INDEX "StoredFile_uploadedByUserId_idx" ON "StoredFile"("uploadedByUserId");

-- CreateIndex
CREATE INDEX "StoredFile_deletedAt_idx" ON "StoredFile"("deletedAt");

-- CreateIndex
CREATE INDEX "StoredFileLink_ownerType_ownerId_kind_idx" ON "StoredFileLink"("ownerType", "ownerId", "kind");

-- CreateIndex
CREATE INDEX "StoredFileLink_fileId_idx" ON "StoredFileLink"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFileLink_fileId_ownerType_ownerId_kind_key" ON "StoredFileLink"("fileId", "ownerType", "ownerId", "kind");

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFileLink" ADD CONSTRAINT "StoredFileLink_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
