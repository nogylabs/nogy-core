-- AlterTable
ALTER TABLE "PortalDomain" ADD COLUMN     "challengeExpiresAt" TIMESTAMP(3),
ADD COLUMN     "lastRetryAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PortalCheck" (
    "id" TEXT NOT NULL,
    "domainId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "PortalCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PortalCheck_dueAt_leaseUntil_idx" ON "PortalCheck"("dueAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "PortalCheck_domainId_generation_kind_key" ON "PortalCheck"("domainId", "generation", "kind");

-- AddForeignKey
ALTER TABLE "PortalCheck" ADD CONSTRAINT "PortalCheck_domainId_fkey" FOREIGN KEY ("domainId") REFERENCES "PortalDomain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

