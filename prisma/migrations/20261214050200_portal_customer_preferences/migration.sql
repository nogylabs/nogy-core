-- AlterEnum
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'PORTAL_CONTACT';

-- AlterTable
ALTER TABLE "StoredFile" ALTER COLUMN "uploadedByUserId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PortalGrant" ADD COLUMN     "chartView" TEXT NOT NULL DEFAULT 'COUNTS';

-- AlterTable
ALTER TABLE "PortalRequestType" ADD COLUMN     "customerTransitionIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

