-- NG-759-P8: Rename Fix Version → Version; add Product/Service catalogue fields.
-- Dual-read: legacy FieldOption rows on VERSION/COMPONENT remain until operators remap (Q6 C→A).

-- Rename FIX_VERSION → VERSION (idempotent)
UPDATE "FieldDefinition"
SET
  "key" = 'VERSION',
  "name" = 'Version',
  "uiHint" = 'TAGS',
  "settings" = COALESCE("settings", '{}'::jsonb) || '{"catalogueSource":"productVersion","catalogueField":true}'::jsonb
WHERE "key" = 'FIX_VERSION';

-- Mark COMPONENT as catalogue-backed (keep existing FieldOptions for dual-read)
UPDATE "FieldDefinition"
SET
  "uiHint" = 'TAGS',
  "settings" = COALESCE("settings", '{}'::jsonb) || '{"catalogueSource":"component","catalogueField":true}'::jsonb
WHERE "key" = 'COMPONENT';

-- PRODUCT
INSERT INTO "FieldDefinition" ("id", "key", "name", "type", "uiHint", "isSystem", "isEditable", "settings", "createdAt", "updatedAt")
SELECT gen_random_uuid(), 'PRODUCT', 'Product', 'MULTI_SELECT', 'TAGS', false, true,
       '{"catalogueSource":"product","catalogueField":true}'::jsonb, NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM "FieldDefinition" WHERE "key" = 'PRODUCT');

-- SERVICE
INSERT INTO "FieldDefinition" ("id", "key", "name", "type", "uiHint", "isSystem", "isEditable", "settings", "createdAt", "updatedAt")
SELECT gen_random_uuid(), 'SERVICE', 'Service', 'MULTI_SELECT', 'TAGS', false, true,
       '{"catalogueSource":"service","catalogueField":true}'::jsonb, NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM "FieldDefinition" WHERE "key" = 'SERVICE');

-- Attach PRODUCT/SERVICE/VERSION/COMPONENT to Software + Complete default schemes when missing
INSERT INTO "FieldSchemeField" ("id", "fieldSchemeId", "fieldId", "required", "hidden", "orderIndex", "createdAt", "updatedAt")
SELECT gen_random_uuid(), fs."id", fd."id", false, false,
  CASE fd."key"
    WHEN 'PRODUCT' THEN 12
    WHEN 'SERVICE' THEN 13
    WHEN 'VERSION' THEN 14
    WHEN 'COMPONENT' THEN 15
    ELSE 50
  END,
  NOW(), NOW()
FROM "FieldScheme" fs
CROSS JOIN "FieldDefinition" fd
WHERE fs."name" IN ('DEFAULT: Software Field Scheme', 'DEFAULT: Complete Field Scheme')
  AND fd."key" IN ('PRODUCT', 'SERVICE', 'VERSION', 'COMPONENT')
  AND NOT EXISTS (
    SELECT 1 FROM "FieldSchemeField" x
    WHERE x."fieldSchemeId" = fs."id" AND x."fieldId" = fd."id"
  );
