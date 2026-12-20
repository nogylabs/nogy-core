-- Installation Help Centre settings and dedicated logo owner.
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'HELP_CENTRE';

ALTER TABLE "PortalPolicy" ADD COLUMN "helpCentre" JSONB NOT NULL DEFAULT '{}';
