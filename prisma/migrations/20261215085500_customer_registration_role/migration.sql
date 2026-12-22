-- AlterEnum
ALTER TYPE "GlobalRole" ADD VALUE 'CUSTOMER';

-- AlterTable
ALTER TABLE "InstanceSettings" ADD COLUMN     "registerAsUser" BOOLEAN NOT NULL DEFAULT false;

