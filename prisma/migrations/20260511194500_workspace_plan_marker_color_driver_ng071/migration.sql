-- Plan markers: Kanban-aligned line colors, release window + optional driver (NG-071 UX fix).

-- AlterTable
ALTER TABLE "WorkspaceMilestone" ADD COLUMN "lineColor" TEXT NOT NULL DEFAULT '#98A2B3';

-- AlterTable: startDate populated from releaseDate for existing rows
ALTER TABLE "WorkspaceRelease" ADD COLUMN "lineColor" TEXT NOT NULL DEFAULT '#98A2B3';
ALTER TABLE "WorkspaceRelease" ADD COLUMN "startDate" TIMESTAMP(3);
UPDATE "WorkspaceRelease" SET "startDate" = "releaseDate" WHERE "startDate" IS NULL;
ALTER TABLE "WorkspaceRelease" ALTER COLUMN "startDate" SET NOT NULL;

-- AlterTable
ALTER TABLE "WorkspaceRelease" ADD COLUMN "driverId" TEXT;

-- AddForeignKey
ALTER TABLE "WorkspaceRelease"
  ADD CONSTRAINT "WorkspaceRelease_driverId_fkey"
  FOREIGN KEY ("driverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Index (lookup by driver rarely; optional)
CREATE INDEX "WorkspaceRelease_driverId_idx" ON "WorkspaceRelease"("driverId");
