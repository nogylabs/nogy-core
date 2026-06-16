-- NGF-079 / NG-722 — create-only external metadata for MCP activity idempotency
ALTER TABLE "Activity" ADD COLUMN "externalSource" TEXT;
ALTER TABLE "Activity" ADD COLUMN "externalRequestId" TEXT;

CREATE INDEX "Activity_workspaceId_externalSource_externalRequestId_idx"
  ON "Activity"("workspaceId", "externalSource", "externalRequestId");

CREATE UNIQUE INDEX "Activity_workspace_external_idempotency_key"
  ON "Activity"("workspaceId", "externalSource", "externalRequestId")
  WHERE "externalSource" IS NOT NULL AND "externalRequestId" IS NOT NULL;
