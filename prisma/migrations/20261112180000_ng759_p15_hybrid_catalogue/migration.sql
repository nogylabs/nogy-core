-- NG-759-P15 — pre-production hybrid catalogue refactor
-- Drops disposable separate P/S/C tables and recreates shared identity model.
-- Safe only because NGF-045 catalogue tables are not in production.

-- Drop old editor / workspace / link / version / entity tables (order matters).
DROP TABLE IF EXISTS "CatalogueProductEditor" CASCADE;
DROP TABLE IF EXISTS "CatalogueServiceEditor" CASCADE;
DROP TABLE IF EXISTS "CatalogueComponentEditor" CASCADE;
DROP TABLE IF EXISTS "WorkspaceProduct" CASCADE;
DROP TABLE IF EXISTS "WorkspaceService" CASCADE;
DROP TABLE IF EXISTS "WorkspaceComponent" CASCADE;
DROP TABLE IF EXISTS "ProductService" CASCADE;
DROP TABLE IF EXISTS "ProductComponent" CASCADE;
DROP TABLE IF EXISTS "ServiceComponent" CASCADE;
DROP TABLE IF EXISTS "ProductVersion" CASCADE;
DROP TABLE IF EXISTS "CatalogueProduct" CASCADE;
DROP TABLE IF EXISTS "CatalogueService" CASCADE;
DROP TABLE IF EXISTS "CatalogueComponent" CASCADE;

-- Enums (ProductVersionStatus may already exist from foundation migration)
DO $$ BEGIN
  CREATE TYPE "CatalogueEntityType" AS ENUM ('PRODUCT', 'SERVICE', 'COMPONENT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "CatalogueRelationshipType" AS ENUM (
    'PRODUCT_SERVICE',
    'PRODUCT_COMPONENT',
    'SERVICE_COMPONENT',
    'PRODUCT_PARENT',
    'SERVICE_PARENT'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProductVersionStatus" AS ENUM ('PLANNED', 'RELEASED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE "CatalogueEntity" (
    "id" TEXT NOT NULL,
    "type" "CatalogueEntityType" NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogueEntity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CatalogueEntity_type_nameNormalized_key" ON "CatalogueEntity"("type", "nameNormalized");
CREATE INDEX "CatalogueEntity_type_archivedAt_idx" ON "CatalogueEntity"("type", "archivedAt");
CREATE INDEX "CatalogueEntity_ownerUserId_idx" ON "CatalogueEntity"("ownerUserId");
CREATE INDEX "CatalogueEntity_nameNormalized_idx" ON "CatalogueEntity"("nameNormalized");

ALTER TABLE "CatalogueEntity" ADD CONSTRAINT "CatalogueEntity_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogueEntity" ADD CONSTRAINT "CatalogueEntity_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CatalogueRelationship" (
    "id" TEXT NOT NULL,
    "sourceEntityId" TEXT NOT NULL,
    "targetEntityId" TEXT NOT NULL,
    "relationshipType" "CatalogueRelationshipType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueRelationship_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CatalogueRelationship_sourceEntityId_targetEntityId_relationshipType_key"
  ON "CatalogueRelationship"("sourceEntityId", "targetEntityId", "relationshipType");
CREATE INDEX "CatalogueRelationship_sourceEntityId_relationshipType_idx" ON "CatalogueRelationship"("sourceEntityId", "relationshipType");
CREATE INDEX "CatalogueRelationship_targetEntityId_relationshipType_idx" ON "CatalogueRelationship"("targetEntityId", "relationshipType");
CREATE INDEX "CatalogueRelationship_relationshipType_idx" ON "CatalogueRelationship"("relationshipType");

ALTER TABLE "CatalogueRelationship" ADD CONSTRAINT "CatalogueRelationship_sourceEntityId_fkey" FOREIGN KEY ("sourceEntityId") REFERENCES "CatalogueEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CatalogueRelationship" ADD CONSTRAINT "CatalogueRelationship_targetEntityId_fkey" FOREIGN KEY ("targetEntityId") REFERENCES "CatalogueEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reject self-links and invalid type pairings (multi-node race safety).
CREATE OR REPLACE FUNCTION catalogue_relationship_validate() RETURNS trigger AS $$
DECLARE
  src_type "CatalogueEntityType";
  tgt_type "CatalogueEntityType";
BEGIN
  IF NEW."sourceEntityId" = NEW."targetEntityId" THEN
    RAISE EXCEPTION 'CatalogueRelationship self-link is not allowed';
  END IF;
  SELECT "type" INTO src_type FROM "CatalogueEntity" WHERE "id" = NEW."sourceEntityId";
  SELECT "type" INTO tgt_type FROM "CatalogueEntity" WHERE "id" = NEW."targetEntityId";
  IF src_type IS NULL OR tgt_type IS NULL THEN
    RAISE EXCEPTION 'CatalogueRelationship endpoints must exist';
  END IF;
  IF NEW."relationshipType" = 'PRODUCT_SERVICE' AND NOT (src_type = 'PRODUCT' AND tgt_type = 'SERVICE') THEN
    RAISE EXCEPTION 'PRODUCT_SERVICE requires PRODUCT → SERVICE';
  END IF;
  IF NEW."relationshipType" = 'PRODUCT_COMPONENT' AND NOT (src_type = 'PRODUCT' AND tgt_type = 'COMPONENT') THEN
    RAISE EXCEPTION 'PRODUCT_COMPONENT requires PRODUCT → COMPONENT';
  END IF;
  IF NEW."relationshipType" = 'SERVICE_COMPONENT' AND NOT (src_type = 'SERVICE' AND tgt_type = 'COMPONENT') THEN
    RAISE EXCEPTION 'SERVICE_COMPONENT requires SERVICE → COMPONENT';
  END IF;
  IF NEW."relationshipType" = 'PRODUCT_PARENT' AND NOT (src_type = 'PRODUCT' AND tgt_type = 'PRODUCT') THEN
    RAISE EXCEPTION 'PRODUCT_PARENT requires PRODUCT → PRODUCT';
  END IF;
  IF NEW."relationshipType" = 'SERVICE_PARENT' AND NOT (src_type = 'SERVICE' AND tgt_type = 'SERVICE') THEN
    RAISE EXCEPTION 'SERVICE_PARENT requires SERVICE → SERVICE';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS catalogue_relationship_validate_trg ON "CatalogueRelationship";
CREATE TRIGGER catalogue_relationship_validate_trg
  BEFORE INSERT OR UPDATE ON "CatalogueRelationship"
  FOR EACH ROW EXECUTE FUNCTION catalogue_relationship_validate();

CREATE TABLE "CatalogueWorkspace" (
    "workspaceId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueWorkspace_pkey" PRIMARY KEY ("workspaceId","entityId")
);

CREATE INDEX "CatalogueWorkspace_entityId_idx" ON "CatalogueWorkspace"("entityId");
CREATE INDEX "CatalogueWorkspace_workspaceId_idx" ON "CatalogueWorkspace"("workspaceId");

ALTER TABLE "CatalogueWorkspace" ADD CONSTRAINT "CatalogueWorkspace_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogueWorkspace" ADD CONSTRAINT "CatalogueWorkspace_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CatalogueEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CatalogueEditor" (
    "entityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueEditor_pkey" PRIMARY KEY ("entityId","userId")
);

CREATE INDEX "CatalogueEditor_userId_idx" ON "CatalogueEditor"("userId");

ALTER TABLE "CatalogueEditor" ADD CONSTRAINT "CatalogueEditor_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CatalogueEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogueEditor" ADD CONSTRAINT "CatalogueEditor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProductVersion" (
    "id" TEXT NOT NULL,
    "productEntityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "ProductVersionStatus" NOT NULL DEFAULT 'PLANNED',
    "startDate" TIMESTAMP(3),
    "plannedReleaseDate" TIMESTAMP(3),
    "actualReleaseDate" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductVersion_productEntityId_nameNormalized_key" ON "ProductVersion"("productEntityId", "nameNormalized");
CREATE INDEX "ProductVersion_productEntityId_status_idx" ON "ProductVersion"("productEntityId", "status");
CREATE INDEX "ProductVersion_archivedAt_idx" ON "ProductVersion"("archivedAt");

ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_productEntityId_fkey" FOREIGN KEY ("productEntityId") REFERENCES "CatalogueEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION product_version_validate_product() RETURNS trigger AS $$
DECLARE
  ent_type "CatalogueEntityType";
BEGIN
  SELECT "type" INTO ent_type FROM "CatalogueEntity" WHERE "id" = NEW."productEntityId";
  IF ent_type IS DISTINCT FROM 'PRODUCT' THEN
    RAISE EXCEPTION 'ProductVersion.productEntityId must reference a PRODUCT CatalogueEntity';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS product_version_validate_product_trg ON "ProductVersion";
CREATE TRIGGER product_version_validate_product_trg
  BEFORE INSERT OR UPDATE OF "productEntityId" ON "ProductVersion"
  FOR EACH ROW EXECUTE FUNCTION product_version_validate_product();
