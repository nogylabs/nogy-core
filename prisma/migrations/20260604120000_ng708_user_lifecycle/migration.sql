-- NG-708 (NGF-051): User lifecycle, origin, nullable email + partial unique, instance toggles

CREATE TYPE "UserOrigin" AS ENUM ('SELF_REGISTERED', 'INVITED', 'ADMIN_CREATED', 'IMPORTED', 'SYSTEM');
CREATE TYPE "UserLifecycleStatus" AS ENUM ('ACTIVE', 'ARCHIVED', 'ANONYMIZED');

ALTER TABLE "User" ADD COLUMN "origin" "UserOrigin" NOT NULL DEFAULT 'ADMIN_CREATED';
ALTER TABLE "User" ADD COLUMN "lifecycleStatus" "UserLifecycleStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "User" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "archivedByUserId" TEXT;
ALTER TABLE "User" ADD COLUMN "anonymizedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "anonymizedByUserId" TEXT;

UPDATE "User" SET "lifecycleStatus" = 'ARCHIVED' WHERE "isAccountEnabled" = false;

WITH first_system_admin AS (
  SELECT "id"
  FROM "User"
  WHERE "globalRole" = 'SYSTEM_ADMIN'
  ORDER BY "createdAt" ASC
  LIMIT 1
)
UPDATE "User"
SET "origin" = 'SYSTEM'
WHERE "id" IN (SELECT "id" FROM first_system_admin);

ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_email_key";
DROP INDEX IF EXISTS "User_email_key";
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
CREATE UNIQUE INDEX "ux_users_email" ON "User"("email") WHERE "email" IS NOT NULL;

ALTER TABLE "InstanceSettings" ADD COLUMN "allowAccountDeletion" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "InstanceSettings" ADD COLUMN "allowUserArchiving" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "InstanceSettings" ADD COLUMN "allowUserAnonymization" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "InstanceSettings" ADD COLUMN "enableOnboardingWizard" BOOLEAN NOT NULL DEFAULT true;
