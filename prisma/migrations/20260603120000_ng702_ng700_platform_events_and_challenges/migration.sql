-- NG-700 Ph0b: workspace membership provenance
ALTER TABLE "WorkspaceMembership" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "WorkspaceMembership" ADD COLUMN IF NOT EXISTS "sourceReferenceId" TEXT;
CREATE INDEX IF NOT EXISTS "WorkspaceMembership_source_sourceReferenceId_idx" ON "WorkspaceMembership"("source", "sourceReferenceId");

-- NG-702: PlatformEvent (append-only)
CREATE TABLE "PlatformEvent" (
    "id" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "actorUserId" TEXT,
    "workspaceId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "sourceType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "metadataJson" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformEvent_createdAt_idx" ON "PlatformEvent"("createdAt");
CREATE INDEX "PlatformEvent_eventType_createdAt_idx" ON "PlatformEvent"("eventType", "createdAt");
CREATE INDEX "PlatformEvent_workspaceId_createdAt_idx" ON "PlatformEvent"("workspaceId", "createdAt");
CREATE INDEX "PlatformEvent_actorUserId_createdAt_idx" ON "PlatformEvent"("actorUserId", "createdAt");

ALTER TABLE "PlatformEvent" ADD CONSTRAINT "PlatformEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PlatformEvent" ADD CONSTRAINT "PlatformEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- NG-700: Event challenge engine
CREATE TABLE "EventChallenge" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "joinToken" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "workspaceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currentPhase" TEXT NOT NULL DEFAULT 'QUEUE',
    "currentPhaseStartedAt" TIMESTAMP(3),
    "currentPhaseEndsAt" TIMESTAMP(3),
    "registrationOpen" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventChallenge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventChallenge_code_key" ON "EventChallenge"("code");
CREATE UNIQUE INDEX "EventChallenge_joinToken_key" ON "EventChallenge"("joinToken");
CREATE INDEX "EventChallenge_workspaceId_idx" ON "EventChallenge"("workspaceId");
CREATE INDEX "EventChallenge_status_idx" ON "EventChallenge"("status");

ALTER TABLE "EventChallenge" ADD CONSTRAINT "EventChallenge_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventChallenge" ADD CONSTRAINT "EventChallenge_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "EventChallengeStep" (
    "id" TEXT NOT NULL,
    "challengeId" TEXT NOT NULL,
    "stepOrder" INTEGER NOT NULL,
    "stepKey" TEXT NOT NULL,

    CONSTRAINT "EventChallengeStep_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventChallengeStep_challengeId_stepOrder_key" ON "EventChallengeStep"("challengeId", "stepOrder");
CREATE UNIQUE INDEX "EventChallengeStep_challengeId_stepKey_key" ON "EventChallengeStep"("challengeId", "stepKey");

ALTER TABLE "EventChallengeStep" ADD CONSTRAINT "EventChallengeStep_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "EventChallenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EventChallengeParticipant" (
    "id" TEXT NOT NULL,
    "challengeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'JOINED',
    "score" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "lastScoreAt" TIMESTAMP(3),
    "lastProcessedEventAt" TIMESTAMP(3),

    CONSTRAINT "EventChallengeParticipant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventChallengeParticipant_challengeId_userId_key" ON "EventChallengeParticipant"("challengeId", "userId");
CREATE INDEX "EventChallengeParticipant_challengeId_score_idx" ON "EventChallengeParticipant"("challengeId", "score");

ALTER TABLE "EventChallengeParticipant" ADD CONSTRAINT "EventChallengeParticipant_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "EventChallenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventChallengeParticipant" ADD CONSTRAINT "EventChallengeParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventChallengeParticipant" ADD CONSTRAINT "EventChallengeParticipant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EventChallengeScoreEvent" (
    "id" TEXT NOT NULL,
    "challengeId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platformEventId" TEXT,
    "stepKey" TEXT,
    "actionKey" TEXT NOT NULL,
    "basePoints" INTEGER NOT NULL,
    "multiplier" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "finalPoints" INTEGER NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventChallengeScoreEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventChallengeScoreEvent_challengeId_participantId_actionKey_key" ON "EventChallengeScoreEvent"("challengeId", "participantId", "actionKey");
CREATE INDEX "EventChallengeScoreEvent_challengeId_occurredAt_idx" ON "EventChallengeScoreEvent"("challengeId", "occurredAt");

ALTER TABLE "EventChallengeScoreEvent" ADD CONSTRAINT "EventChallengeScoreEvent_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "EventChallenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventChallengeScoreEvent" ADD CONSTRAINT "EventChallengeScoreEvent_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "EventChallengeParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventChallengeScoreEvent" ADD CONSTRAINT "EventChallengeScoreEvent_platformEventId_fkey" FOREIGN KEY ("platformEventId") REFERENCES "PlatformEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
