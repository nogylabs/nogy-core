-- NG-401: Workspace.metadata for activity type usage counters
ALTER TABLE "Workspace" ADD COLUMN "metadata" JSONB;
