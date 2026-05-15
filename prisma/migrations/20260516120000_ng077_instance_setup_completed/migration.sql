-- NG-077: canonical instance setup completion flag
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "setupCompleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "setupCompletedAt" TIMESTAMP(3);

-- Existing initialized instances (row present before this migration) are treated as already set up.
UPDATE "InstanceSettings"
SET "setupCompleted" = true,
    "setupCompletedAt" = COALESCE("setupCompletedAt", NOW())
WHERE "id" = 'INSTANCE';
