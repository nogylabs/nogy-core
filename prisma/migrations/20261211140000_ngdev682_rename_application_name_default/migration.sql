-- NGDEV-682 / rebrand: InstanceSettings.applicationName default NoGira → NoGy
ALTER TABLE "InstanceSettings" ALTER COLUMN "applicationName" SET DEFAULT 'NoGy';

-- Rows still on the old product default (unchanged custom names preserved)
UPDATE "InstanceSettings" SET "applicationName" = 'NoGy' WHERE "applicationName" = 'NoGira';
