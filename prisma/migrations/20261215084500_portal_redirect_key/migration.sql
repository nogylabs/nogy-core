-- AlterTable
ALTER TABLE "WorkspacePortal" ADD COLUMN     "publicKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePortal_publicKey_key" ON "WorkspacePortal"("publicKey");

