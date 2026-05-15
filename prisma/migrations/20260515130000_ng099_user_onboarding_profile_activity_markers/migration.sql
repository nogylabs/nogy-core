-- NG-099: user onboarding profile (Ph3) + optional activity catalog markers (provision)
CREATE TABLE "UserOnboardingProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "intentKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "departmentKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "catalogVersion" INTEGER NOT NULL DEFAULT 1,
    "completedFirstRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserOnboardingProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserOnboardingProfile_userId_key" ON "UserOnboardingProfile"("userId");

CREATE INDEX "UserOnboardingProfile_userId_idx" ON "UserOnboardingProfile"("userId");

ALTER TABLE "UserOnboardingProfile" ADD CONSTRAINT "UserOnboardingProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Activity" ADD COLUMN "onboardingCatalogKey" TEXT,
ADD COLUMN "onboardingCatalogVersion" INTEGER,
ADD COLUMN "onboardingSource" TEXT;

CREATE INDEX "Activity_workspaceId_assigneeId_onboardingCatalogKey_idx" ON "Activity"("workspaceId", "assigneeId", "onboardingCatalogKey");
