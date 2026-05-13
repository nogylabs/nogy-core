-- NG-096: domain events, notification jobs, workspace notification schemes

-- CreateEnum
CREATE TYPE "DomainEventDispatchStatus" AS ENUM ('PENDING', 'DISPATCHED', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationJobType" AS ENUM ('EMAIL_DELIVERY');

-- AlterTable
ALTER TABLE "InstanceSettings" ADD COLUMN "domainEventsRetentionDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "InstanceSettings" ADD COLUMN "domainEventsRetainIndefinitely" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InstanceSettings" ADD COLUMN "notificationJobsDoneRetentionDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "InstanceSettings" ADD COLUMN "notificationJobsFailedRetentionDays" INTEGER NOT NULL DEFAULT 90;

-- CreateTable
CREATE TABLE "DomainEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "workspaceId" TEXT,
    "activityId" TEXT,
    "boardId" TEXT,
    "actorUserId" TEXT,
    "integrationEventId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "dedupeKey" TEXT,
    "dispatchStatus" "DomainEventDispatchStatus" NOT NULL DEFAULT 'PENDING',
    "dispatchError" TEXT,
    "dispatchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationJob" (
    "id" TEXT NOT NULL,
    "type" "NotificationJobType" NOT NULL,
    "status" "NotificationJobStatus" NOT NULL DEFAULT 'PENDING',
    "domainEventId" TEXT,
    "payload" JSONB NOT NULL,
    "dedupeKey" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationScheme" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationScheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationRule" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "roleKey" TEXT NOT NULL,
    "eventTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "channels" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "settings" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DomainEvent_dedupeKey_key" ON "DomainEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "DomainEvent_dispatchStatus_createdAt_idx" ON "DomainEvent"("dispatchStatus", "createdAt");

-- CreateIndex
CREATE INDEX "DomainEvent_workspaceId_createdAt_idx" ON "DomainEvent"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "DomainEvent_type_createdAt_idx" ON "DomainEvent"("type", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationJob_dedupeKey_key" ON "NotificationJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationJob_status_availableAt_idx" ON "NotificationJob"("status", "availableAt");

-- CreateIndex
CREATE INDEX "NotificationJob_type_status_idx" ON "NotificationJob"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationScheme_workspaceId_key" ON "NotificationScheme"("workspaceId");

-- CreateIndex
CREATE INDEX "NotificationRule_schemeId_idx" ON "NotificationRule"("schemeId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationRule_schemeId_ruleKey_key" ON "NotificationRule"("schemeId", "ruleKey");

-- AddForeignKey
ALTER TABLE "DomainEvent" ADD CONSTRAINT "DomainEvent_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "DomainEvent" ADD CONSTRAINT "DomainEvent_activityId_fkey"
FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DomainEvent" ADD CONSTRAINT "DomainEvent_boardId_fkey"
FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "DomainEvent" ADD CONSTRAINT "DomainEvent_actorUserId_fkey"
FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "NotificationJob" ADD CONSTRAINT "NotificationJob_domainEventId_fkey"
FOREIGN KEY ("domainEventId") REFERENCES "DomainEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "NotificationScheme" ADD CONSTRAINT "NotificationScheme_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NotificationRule" ADD CONSTRAINT "NotificationRule_schemeId_fkey"
FOREIGN KEY ("schemeId") REFERENCES "NotificationScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;
