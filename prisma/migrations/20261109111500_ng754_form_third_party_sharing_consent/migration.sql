-- NG-754 — optional third-party sharing consent on public forms (GDPR)
ALTER TABLE "ActivityForm" ADD COLUMN "thirdPartySharingEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ActivityForm" ADD COLUMN "thirdPartySharingParties" TEXT;
ALTER TABLE "ActivityForm" ADD COLUMN "thirdPartySharingPurpose" TEXT;

ALTER TABLE "Activity" ADD COLUMN "thirdPartySharingAcceptedAt" TIMESTAMP(3);
