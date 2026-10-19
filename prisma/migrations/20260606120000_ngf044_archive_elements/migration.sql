-- NGF-044 / NG-715 — unified archivedAt contract for Activity, WikiPage, Whiteboard

-- ActivityEventType lifecycle events
ALTER TYPE "ActivityEventType" ADD VALUE IF NOT EXISTS 'ARCHIVED';
ALTER TYPE "ActivityEventType" ADD VALUE IF NOT EXISTS 'RESTORED';
ALTER TYPE "ActivityEventType" ADD VALUE IF NOT EXISTS 'PURGED';

-- Activity
ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT;
CREATE INDEX IF NOT EXISTS "Activity_workspaceId_archivedAt_idx" ON "Activity"("workspaceId", "archivedAt");
DO $$ BEGIN
  ALTER TABLE "Activity" ADD CONSTRAINT "Activity_archivedByUserId_fkey"
    FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- WikiPage: migrate deletedAt -> archivedAt
ALTER TABLE "WikiPage" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "WikiPage" ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT;
UPDATE "WikiPage" SET "archivedAt" = "deletedAt" WHERE "deletedAt" IS NOT NULL AND "archivedAt" IS NULL;
ALTER TABLE "WikiPage" DROP COLUMN IF EXISTS "deletedAt";
DROP INDEX IF EXISTS "WikiPage_deletedAt_idx";
CREATE INDEX IF NOT EXISTS "WikiPage_archivedAt_idx" ON "WikiPage"("archivedAt");
DO $$ BEGIN
  ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_archivedByUserId_fkey"
    FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Whiteboard: migrate deletedAt -> archivedAt
ALTER TABLE "Whiteboard" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Whiteboard" ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT;
UPDATE "Whiteboard" SET "archivedAt" = "deletedAt" WHERE "deletedAt" IS NOT NULL AND "archivedAt" IS NULL;
ALTER TABLE "Whiteboard" DROP COLUMN IF EXISTS "deletedAt";
DROP INDEX IF EXISTS "Whiteboard_deletedAt_idx";
DROP INDEX IF EXISTS "Whiteboard_workspaceId_deletedAt_idx";
CREATE INDEX IF NOT EXISTS "Whiteboard_archivedAt_idx" ON "Whiteboard"("archivedAt");
CREATE INDEX IF NOT EXISTS "Whiteboard_workspaceId_archivedAt_idx" ON "Whiteboard"("workspaceId", "archivedAt");
DO $$ BEGIN
  ALTER TABLE "Whiteboard" ADD CONSTRAINT "Whiteboard_archivedByUserId_fkey"
    FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
