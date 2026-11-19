-- NGF-019 / NGDEV-397: WorkSession, TimeEntry, Activity soft-delete + estimate/tracking

CREATE TYPE "ActivityTrackingMode" AS ENUM ('AUTOMATIC', 'MANUAL_ONLY', 'ROLLUP_ONLY');
CREATE TYPE "TimeEntrySource" AS ENUM ('MANUAL', 'AUTO_CONFIRMED');

ALTER TABLE "EstimationLevelDefault"
  ADD COLUMN "trackingMode" "ActivityTrackingMode" NOT NULL DEFAULT 'AUTOMATIC';

ALTER TABLE "Activity"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "estimateMode" "EstimationMode",
  ADD COLUMN "estimateMinutes" INTEGER,
  ADD COLUMN "trackingMode" "ActivityTrackingMode" NOT NULL DEFAULT 'AUTOMATIC',
  ADD COLUMN "spentDirectMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "spentChildrenMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "effectiveEstimateMinutes" INTEGER,
  ADD COLUMN "aggregatesVersion" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Activity_workspaceId_deletedAt_idx" ON "Activity"("workspaceId", "deletedAt");

CREATE TABLE "WorkSession" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "reviewedThrough" TIMESTAMP(3),
    "calendarRevisionId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkSession_activityId_endedAt_idx" ON "WorkSession"("activityId", "endedAt");
CREATE INDEX "WorkSession_activityId_startedAt_idx" ON "WorkSession"("activityId", "startedAt");
CREATE INDEX "WorkSession_calendarRevisionId_idx" ON "WorkSession"("calendarRevisionId");
CREATE UNIQUE INDEX "WorkSession_activityId_open_uidx" ON "WorkSession"("activityId") WHERE "endedAt" IS NULL;

CREATE TABLE "TimeEntry" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "source" "TimeEntrySource" NOT NULL,
    "sessionId" TEXT,
    "description" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TimeEntry_activityId_workDate_idx" ON "TimeEntry"("activityId", "workDate");
CREATE INDEX "TimeEntry_authorUserId_workDate_idx" ON "TimeEntry"("authorUserId", "workDate");
CREATE INDEX "TimeEntry_sessionId_idx" ON "TimeEntry"("sessionId");
CREATE INDEX "TimeEntry_activityId_deletedAt_createdAt_idx" ON "TimeEntry"("activityId", "deletedAt", "createdAt");

ALTER TABLE "WorkSession" ADD CONSTRAINT "WorkSession_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkSession" ADD CONSTRAINT "WorkSession_calendarRevisionId_fkey"
  FOREIGN KEY ("calendarRevisionId") REFERENCES "WorkingCalendarRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_authorUserId_fkey"
  FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "WorkSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
