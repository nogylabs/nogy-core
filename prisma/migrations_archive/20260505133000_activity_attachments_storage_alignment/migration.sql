-- Drop legacy attachment table if it exists (schema-only drift in some environments).
DROP TABLE IF EXISTS "ActivityAttachment";

-- StoredFile: ownership lives on StoredFileLink only (NG-062).
DROP INDEX IF EXISTS "StoredFile_ownerType_ownerId_idx";
ALTER TABLE "StoredFile" DROP COLUMN IF EXISTS "ownerType";
ALTER TABLE "StoredFile" DROP COLUMN IF EXISTS "ownerId";
