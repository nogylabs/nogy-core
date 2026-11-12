-- NG-756-PX4: Custom appearance extras (sidebar text, active menu, density)
ALTER TABLE "InstanceSettings"
  ADD COLUMN IF NOT EXISTS "appearanceCustomSidebarFg" TEXT,
  ADD COLUMN IF NOT EXISTS "appearanceCustomSelected" TEXT,
  ADD COLUMN IF NOT EXISTS "appearanceCustomSelectedFg" TEXT,
  ADD COLUMN IF NOT EXISTS "appearanceDensity" TEXT;
