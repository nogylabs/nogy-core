-- NG-756-PX5: Custom primary button colours
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearanceCustomPrimary" TEXT;
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearanceCustomPrimaryFg" TEXT;
