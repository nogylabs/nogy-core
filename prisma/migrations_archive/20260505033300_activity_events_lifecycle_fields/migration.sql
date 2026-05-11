-- CreateEnum
CREATE TYPE "ActivityEventType" AS ENUM ('CREATED', 'STATUS_CHANGED', 'ASSIGNEE_CHANGED', 'FIELD_CHANGED', 'COMPLETED_SET', 'COMPLETED_CLEARED');

-- AlterTable
ALTER TABLE "Activity"
  ADD COLUMN "completedAt" TIMESTAMP(3),
  ADD COLUMN "creatorId" TEXT,
  ADD COLUMN "dueDate" TIMESTAMP(3),
  ADD COLUMN "startDate" TIMESTAMP(3),
  ADD COLUMN "tags" JSONB;

-- CreateTable
CREATE TABLE "ActivityEvent" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL DEFAULT 'activity',
    "type" "ActivityEventType" NOT NULL,
    "actorId" TEXT,
    "fieldKey" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityEvent_activityId_createdAt_idx" ON "ActivityEvent"("activityId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_type_createdAt_idx" ON "ActivityEvent"("type", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_actorId_idx" ON "ActivityEvent"("actorId");

-- CreateIndex
CREATE INDEX "ActivityEvent_fieldKey_idx" ON "ActivityEvent"("fieldKey");

-- CreateIndex
CREATE INDEX "Activity_creatorId_idx" ON "Activity"("creatorId");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_dueDate_idx" ON "Activity"("workspaceId", "dueDate");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_completedAt_idx" ON "Activity"("workspaceId", "completedAt");

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityEvent" ADD CONSTRAINT "ActivityEvent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityEvent" ADD CONSTRAINT "ActivityEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
