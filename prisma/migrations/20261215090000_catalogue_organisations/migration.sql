-- DropForeignKey
ALTER TABLE "CustomerOrganization" DROP CONSTRAINT "CustomerOrganization_workspaceId_fkey";

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "organisationScope" TEXT NOT NULL DEFAULT 'LEGACY';

-- AlterTable
ALTER TABLE "CustomerOrganization" ADD COLUMN     "catalogueKey" TEXT,
ALTER COLUMN "workspaceId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "WorkspaceOrganisation" (
    "workspaceId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,

    CONSTRAINT "WorkspaceOrganisation_pkey" PRIMARY KEY ("workspaceId","organizationId")
);

-- CreateIndex
CREATE INDEX "WorkspaceOrganisation_organizationId_idx" ON "WorkspaceOrganisation"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerOrganization_catalogueKey_key" ON "CustomerOrganization"("catalogueKey");

-- AddForeignKey
ALTER TABLE "CustomerOrganization" ADD CONSTRAINT "CustomerOrganization_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceOrganisation" ADD CONSTRAINT "WorkspaceOrganisation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceOrganisation" ADD CONSTRAINT "WorkspaceOrganisation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "CustomerOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

