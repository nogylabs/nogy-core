-- NG-501: First-class Sprint, SprintActivity, SprintRetroCard

CREATE TYPE "SprintStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED');

CREATE TABLE "Sprint" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT,
    "status" "SprintStatus" NOT NULL DEFAULT 'PLANNED',
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sprint_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SprintActivity" (
    "id" TEXT NOT NULL,
    "sprintId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "committedAtStart" BOOLEAN NOT NULL DEFAULT false,
    "addedAfterStart" BOOLEAN NOT NULL DEFAULT false,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "storyPointsSnapshot" DOUBLE PRECISION,

    CONSTRAINT "SprintActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SprintRetroCard" (
    "id" TEXT NOT NULL,
    "sprintId" TEXT NOT NULL,
    "columnKey" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SprintRetroCard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SprintActivity_sprintId_activityId_key" ON "SprintActivity"("sprintId", "activityId");
CREATE INDEX "SprintActivity_activityId_idx" ON "SprintActivity"("activityId");
CREATE INDEX "SprintActivity_sprintId_committedAtStart_idx" ON "SprintActivity"("sprintId", "committedAtStart");
CREATE INDEX "SprintActivity_sprintId_addedAfterStart_idx" ON "SprintActivity"("sprintId", "addedAfterStart");

CREATE INDEX "Sprint_boardId_status_idx" ON "Sprint"("boardId", "status");
CREATE INDEX "Sprint_boardId_startDate_idx" ON "Sprint"("boardId", "startDate");
CREATE INDEX "Sprint_status_idx" ON "Sprint"("status");

CREATE INDEX "SprintRetroCard_sprintId_columnKey_idx" ON "SprintRetroCard"("sprintId", "columnKey");

ALTER TABLE "Sprint" ADD CONSTRAINT "Sprint_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Sprint" ADD CONSTRAINT "Sprint_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SprintActivity" ADD CONSTRAINT "SprintActivity_sprintId_fkey" FOREIGN KEY ("sprintId") REFERENCES "Sprint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SprintActivity" ADD CONSTRAINT "SprintActivity_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SprintRetroCard" ADD CONSTRAINT "SprintRetroCard_sprintId_fkey" FOREIGN KEY ("sprintId") REFERENCES "Sprint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
