-- NG-713: one-time wizard-OFF board redirect flag
ALTER TABLE "UserOnboardingProfile" ADD COLUMN "onboardingFirstRunRedirectedAt" TIMESTAMP(3);

UPDATE "UserOnboardingProfile"
SET "onboardingFirstRunRedirectedAt" = "completedFirstRunAt"
WHERE "completedFirstRunAt" IS NOT NULL
  AND "onboardingFirstRunRedirectedAt" IS NULL;
