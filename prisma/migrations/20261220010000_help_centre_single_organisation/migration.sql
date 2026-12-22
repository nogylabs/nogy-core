-- One active organisation per customer, pending customer accounts, and organisation-catalogue links.

ALTER TABLE "PortalContact" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "OrganizationMember" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "OrganizationCatalogueLink" (
    "organizationId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationCatalogueLink_pkey" PRIMARY KEY ("organizationId","entityId")
);

CREATE INDEX "OrganizationCatalogueLink_entityId_idx" ON "OrganizationCatalogueLink"("entityId");

ALTER TABLE "OrganizationCatalogueLink" ADD CONSTRAINT "OrganizationCatalogueLink_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "CustomerOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationCatalogueLink" ADD CONSTRAINT "OrganizationCatalogueLink_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CatalogueEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the higher organisation id for each duplicate active membership.
WITH ranked AS (
  SELECT
    "organizationId",
    "contactId",
    ROW_NUMBER() OVER (PARTITION BY "contactId" ORDER BY "organizationId" DESC) AS rn
  FROM "OrganizationMember"
  WHERE "revokedAt" IS NULL
)
UPDATE "OrganizationMember" AS member
SET "revokedAt" = CURRENT_TIMESTAMP
FROM ranked
WHERE member."organizationId" = ranked."organizationId"
  AND member."contactId" = ranked."contactId"
  AND ranked.rn > 1;

DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT c.email, kept."organizationId" AS kept_id, revoked."organizationId" AS revoked_id
    FROM "OrganizationMember" revoked
    JOIN "PortalContact" c ON c.id = revoked."contactId"
    JOIN "OrganizationMember" kept ON kept."contactId" = revoked."contactId" AND kept."revokedAt" IS NULL
    WHERE revoked."revokedAt" IS NOT NULL
      AND revoked."createdAt" <= CURRENT_TIMESTAMP
  LOOP
    RAISE NOTICE 'membership cleanup contact=% kept=% revoked=%', rec.email, rec.kept_id, rec.revoked_id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX "OrganizationMember_contactId_active_key"
  ON "OrganizationMember"("contactId")
  WHERE "revokedAt" IS NULL;

-- Link contacts that already have a matching user account.
UPDATE "PortalContact" AS contact
SET "linkedUserId" = usr.id
FROM "User" AS usr
WHERE contact."linkedUserId" IS NULL
  AND usr.email IS NOT NULL
  AND lower(usr.email) = lower(contact.email);

-- Create pending CUSTOMER accounts for remaining contacts.
INSERT INTO "User" (
  id, email, "fullName", timezone, "emailVerified", "isAccountEnabled",
  origin, "lifecycleStatus", "globalRole", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  contact.email,
  split_part(contact.email, '@', 1),
  'UTC',
  false,
  true,
  'ADMIN_CREATED',
  'ACTIVE',
  'CUSTOMER',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "PortalContact" AS contact
WHERE contact."linkedUserId" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "User" AS usr
    WHERE usr.email IS NOT NULL AND lower(usr.email) = lower(contact.email)
  );

UPDATE "PortalContact" AS contact
SET "linkedUserId" = usr.id
FROM "User" AS usr
WHERE contact."linkedUserId" IS NULL
  AND usr.email IS NOT NULL
  AND lower(usr.email) = lower(contact.email);

INSERT INTO "UserDirectoryAccount" (id, "userId", "directoryId", username, "isActive", "createdAt", "updatedAt")
SELECT
  gen_random_uuid()::text,
  usr.id,
  directory.id,
  usr.email,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "User" AS usr
JOIN "Directory" AS directory ON directory.type = 'INTERNAL' AND directory."isDefault" = true
WHERE usr."globalRole" = 'CUSTOMER'
  AND usr.email IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "UserDirectoryAccount" AS account
    WHERE account."userId" = usr.id AND account."directoryId" = directory.id
  );
