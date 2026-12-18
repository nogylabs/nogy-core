-- AlterTable
ALTER TABLE "CustomerOrganization" ADD COLUMN     "logoPng" BYTEA;

-- AlterTable
ALTER TABLE "PortalSlaCycle" ADD COLUMN     "nextWakeAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PortalSlaRevision" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalSlaRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalSlaRevision_policyId_version_key" ON "PortalSlaRevision"("policyId", "version");

-- CreateIndex
CREATE INDEX "PortalSlaCycle_nextWakeAt_idx" ON "PortalSlaCycle"("nextWakeAt");

-- AddForeignKey
ALTER TABLE "PortalSlaRevision" ADD CONSTRAINT "PortalSlaRevision_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "PortalSlaPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

