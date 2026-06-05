-- NG-714 P1: workspace whiteboards

-- CreateTable
CREATE TABLE "Whiteboard" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "documentJson" JSONB NOT NULL,
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Whiteboard_pkey" PRIMARY KEY ("id")
);

-- AlterEnum
ALTER TYPE "FavoriteTargetType" ADD VALUE 'WHITEBOARD';

-- AlterEnum
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'WHITEBOARD';

-- AlterEnum
ALTER TYPE "StoredFileKind" ADD VALUE 'WHITEBOARD_ATTACHMENT';

-- CreateIndex
CREATE INDEX "Whiteboard_workspaceId_idx" ON "Whiteboard"("workspaceId");

-- CreateIndex
CREATE INDEX "Whiteboard_workspaceId_deletedAt_idx" ON "Whiteboard"("workspaceId", "deletedAt");

-- CreateIndex
CREATE INDEX "Whiteboard_deletedAt_idx" ON "Whiteboard"("deletedAt");

-- AddForeignKey
ALTER TABLE "Whiteboard" ADD CONSTRAINT "Whiteboard_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Whiteboard" ADD CONSTRAINT "Whiteboard_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Whiteboard" ADD CONSTRAINT "Whiteboard_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
