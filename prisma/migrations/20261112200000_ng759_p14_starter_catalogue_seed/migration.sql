-- NG-759-P14: starter catalogue provenance + once-per-instance completion marker

ALTER TABLE "InstanceSettings"
  ADD COLUMN IF NOT EXISTS "starterCatalogueSeedVersion" INTEGER,
  ADD COLUMN IF NOT EXISTS "starterCatalogueSeededAt" TIMESTAMP(3);

ALTER TABLE "CatalogueEntity"
  ADD COLUMN IF NOT EXISTS "seedKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "CatalogueEntity_seedKey_key" ON "CatalogueEntity"("seedKey");
