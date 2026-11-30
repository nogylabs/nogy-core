-- NG-779-P7-perf-opt Phase 1 — Activity list indexes for roots / expand (no CONCURRENTLY: Prisma migrate txn)
CREATE INDEX IF NOT EXISTS "Activity_workspaceId_createdAt_id_idx" ON "Activity"("workspaceId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Activity_workspaceId_parentId_archivedAt_idx" ON "Activity"("workspaceId", "parentId", "archivedAt");
CREATE INDEX IF NOT EXISTS "Activity_parentId_idx" ON "Activity"("parentId");
