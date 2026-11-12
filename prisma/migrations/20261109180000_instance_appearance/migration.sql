-- NG-756-P1: organisation appearance presets (Light / Standard / Custom)
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearancePreset" TEXT NOT NULL DEFAULT 'LIGHT';
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearanceCustomSidebar" TEXT;
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearanceCustomHeader" TEXT;
ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "appearanceCustomBackground" TEXT;
