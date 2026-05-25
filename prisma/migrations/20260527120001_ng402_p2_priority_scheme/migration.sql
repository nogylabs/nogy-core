-- NG-402-P2: PriorityScheme tables, Activity.priorityOptionId, seed + backfill

ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "priorityOptionId" TEXT;

CREATE TABLE IF NOT EXISTS "PriorityScheme" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "isSystemDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriorityScheme_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PriorityOption" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "weight" INTEGER NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriorityOption_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PriorityScheme_workspaceId_idx" ON "PriorityScheme"("workspaceId");
CREATE INDEX IF NOT EXISTS "PriorityScheme_workspaceId_isActive_idx" ON "PriorityScheme"("workspaceId", "isActive");
CREATE INDEX IF NOT EXISTS "PriorityOption_schemeId_weight_idx" ON "PriorityOption"("schemeId", "weight");
CREATE UNIQUE INDEX IF NOT EXISTS "PriorityOption_schemeId_key_key" ON "PriorityOption"("schemeId", "key");
CREATE INDEX IF NOT EXISTS "Activity_priorityOptionId_idx" ON "Activity"("priorityOptionId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Activity_priorityOptionId_fkey'
  ) THEN
    ALTER TABLE "Activity" ADD CONSTRAINT "Activity_priorityOptionId_fkey" FOREIGN KEY ("priorityOptionId") REFERENCES "PriorityOption"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PriorityScheme_workspaceId_fkey'
  ) THEN
    ALTER TABLE "PriorityScheme" ADD CONSTRAINT "PriorityScheme_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PriorityOption_schemeId_fkey'
  ) THEN
    ALTER TABLE "PriorityOption" ADD CONSTRAINT "PriorityOption_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "PriorityScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

INSERT INTO "PriorityScheme" ("id", "workspaceId", "name", "isSystemDefault", "isActive", "updatedAt")
SELECT '00000000-0000-4000-8000-000000000402', NULL, 'System default priorities', true, true, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "PriorityScheme" WHERE "isSystemDefault" = true AND "workspaceId" IS NULL
);

INSERT INTO "PriorityOption" ("id", "schemeId", "key", "name", "color", "weight", "isDefault", "updatedAt")
SELECT v.id, s.id, v.key, v.name, v.color, v.weight, v."isDefault", CURRENT_TIMESTAMP
FROM "PriorityScheme" s
CROSS JOIN (VALUES
  ('40200000-0000-4000-8000-000000000001'::text, 'LOWEST', 'Lowest', '#9CA3AF', 0, false),
  ('40200000-0000-4000-8000-000000000002'::text, 'LOW', 'Low', '#3B82F6', 10, false),
  ('40200000-0000-4000-8000-000000000003'::text, 'MEDIUM', 'Medium', '#EAB308', 20, true),
  ('40200000-0000-4000-8000-000000000004'::text, 'HIGH', 'High', '#F97316', 30, false),
  ('40200000-0000-4000-8000-000000000005'::text, 'CRITICAL', 'Critical', '#B42318', 40, false)
) AS v(id, key, name, color, weight, "isDefault")
WHERE s."isSystemDefault" = true AND s."workspaceId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "PriorityOption" o WHERE o."schemeId" = s.id LIMIT 1);

UPDATE "FieldDefinition" SET "type" = 'PRIORITY' WHERE "key" = 'PRIORITY';

UPDATE "Activity" a
SET "priorityOptionId" = po.id
FROM "ActivityFieldValue" afv
JOIN "FieldDefinition" fd ON fd.id = afv."fieldId" AND fd."key" = 'PRIORITY'
JOIN "FieldOption" fo ON fo.id = afv."optionId"
JOIN "PriorityScheme" ps ON ps."isSystemDefault" = true AND ps."workspaceId" IS NULL
JOIN "PriorityOption" po ON po."schemeId" = ps.id AND po."key" = fo."key"
WHERE a.id = afv."activityId" AND a."priorityOptionId" IS NULL;

UPDATE "Activity" a
SET "priorityOptionId" = po.id
FROM "PriorityScheme" ps
JOIN "PriorityOption" po ON po."schemeId" = ps.id AND po."isDefault" = true
WHERE a."priorityOptionId" IS NULL
  AND ps."isSystemDefault" = true AND ps."workspaceId" IS NULL;
