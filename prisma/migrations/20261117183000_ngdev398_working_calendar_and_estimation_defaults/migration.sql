-- NGF-019 / NGDEV-398: Working Calendar + workspace Estimation defaults

CREATE TYPE "EstimationMode" AS ENUM ('MANUAL', 'ROLLUP');

CREATE TABLE "WorkingCalendar" (
    "id" TEXT NOT NULL,
    "instanceKey" TEXT NOT NULL DEFAULT 'INSTANCE',
    "workingDays" JSONB NOT NULL,
    "dailyHoursMinutes" INTEGER NOT NULL DEFAULT 480,
    "workStartTime" TEXT NOT NULL DEFAULT '08:00',
    "workEndTime" TEXT NOT NULL DEFAULT '16:00',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkingCalendar_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkingCalendar_instanceKey_key" ON "WorkingCalendar"("instanceKey");

CREATE TABLE "WorkingCalendarHoliday" (
    "id" TEXT NOT NULL,
    "workingCalendarId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "name" TEXT NOT NULL,
    "repeatYearly" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkingCalendarHoliday_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WorkingCalendarHoliday_workingCalendarId_startDate_endDate_idx"
  ON "WorkingCalendarHoliday"("workingCalendarId", "startDate", "endDate");

CREATE TABLE "WorkingCalendarRevision" (
    "id" TEXT NOT NULL,
    "workingCalendarId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "configSnapshot" JSONB NOT NULL,
    "holidaysSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkingCalendarRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkingCalendarRevision_workingCalendarId_versionNumber_key"
  ON "WorkingCalendarRevision"("workingCalendarId", "versionNumber");

CREATE INDEX "WorkingCalendarRevision_workingCalendarId_effectiveFrom_idx"
  ON "WorkingCalendarRevision"("workingCalendarId", "effectiveFrom");

CREATE TABLE "EstimationScheme" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "isSystemDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EstimationScheme_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EstimationScheme_workspaceId_idx" ON "EstimationScheme"("workspaceId");
CREATE INDEX "EstimationScheme_workspaceId_isActive_idx" ON "EstimationScheme"("workspaceId", "isActive");

CREATE TABLE "EstimationLevelDefault" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "mode" "EstimationMode" NOT NULL DEFAULT 'MANUAL',
    "effortMinutes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EstimationLevelDefault_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EstimationLevelDefault_schemeId_level_key" ON "EstimationLevelDefault"("schemeId", "level");
CREATE INDEX "EstimationLevelDefault_schemeId_level_idx" ON "EstimationLevelDefault"("schemeId", "level");

ALTER TABLE "WorkingCalendarHoliday"
  ADD CONSTRAINT "WorkingCalendarHoliday_workingCalendarId_fkey"
  FOREIGN KEY ("workingCalendarId") REFERENCES "WorkingCalendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkingCalendarRevision"
  ADD CONSTRAINT "WorkingCalendarRevision_workingCalendarId_fkey"
  FOREIGN KEY ("workingCalendarId") REFERENCES "WorkingCalendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EstimationScheme"
  ADD CONSTRAINT "EstimationScheme_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EstimationLevelDefault"
  ADD CONSTRAINT "EstimationLevelDefault_schemeId_fkey"
  FOREIGN KEY ("schemeId") REFERENCES "EstimationScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;
