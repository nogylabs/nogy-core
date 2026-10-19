-- NG-608 Ph2: wizard progress rows + priorPmTool on onboarding profile
ALTER TABLE "UserOnboardingProfile" ADD COLUMN "priorPmTool" TEXT;

CREATE TABLE "UserOnboardingWizard" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "wizardKey" TEXT NOT NULL,
    "wizardVersion" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'not_started',
    "currentStepKey" TEXT,
    "contextJson" JSONB,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserOnboardingWizard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserOnboardingWizard_userId_wizardKey_wizardVersion_key" ON "UserOnboardingWizard"("userId", "wizardKey", "wizardVersion");

CREATE INDEX "UserOnboardingWizard_userId_idx" ON "UserOnboardingWizard"("userId");

ALTER TABLE "UserOnboardingWizard" ADD CONSTRAINT "UserOnboardingWizard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
