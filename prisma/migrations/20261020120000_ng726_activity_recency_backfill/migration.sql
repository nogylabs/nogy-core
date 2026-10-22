-- NG-726-P12: keep older activities in the mobile last-activity search.
-- Rows written before lastActivityAt existed, or updated without touching it, sort out of place.
UPDATE "Activity"
SET
  "lastActivityAt" = COALESCE("updatedAt", "createdAt", CURRENT_TIMESTAMP),
  "lastActivityType" = COALESCE("lastActivityType", 'UPDATED'::"ActivityRecencyType")
WHERE "lastActivityAt" IS NULL
   OR "lastActivityType" IS NULL;

UPDATE "Activity"
SET
  "lastActivityAt" = "updatedAt",
  "lastActivityType" = 'UPDATED'::"ActivityRecencyType"
WHERE "updatedAt" > "lastActivityAt" + INTERVAL '1 second';
