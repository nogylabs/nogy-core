-- AlterTable
ALTER TABLE "PortalOffering" ADD COLUMN     "defaultAgentId" TEXT,
ADD COLUMN     "relatedEntityId" TEXT;

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "offeringId" TEXT,
ADD COLUMN     "offeringSelection" JSONB;

-- CreateTable
CREATE TABLE "PortalOfferingAudience" (
    "offeringId" TEXT NOT NULL,
    "organizationPortalId" TEXT NOT NULL,

    CONSTRAINT "PortalOfferingAudience_pkey" PRIMARY KEY ("offeringId","organizationPortalId")
);

-- CreateTable
CREATE TABLE "PortalOfferingChoice" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "versionId" TEXT,
    "componentId" TEXT,

    CONSTRAINT "PortalOfferingChoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalOfferingHelp" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),

    CONSTRAINT "PortalOfferingHelp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PortalOfferingAudience_organizationPortalId_idx" ON "PortalOfferingAudience"("organizationPortalId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalOfferingChoice_offeringId_versionId_key" ON "PortalOfferingChoice"("offeringId", "versionId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalOfferingChoice_offeringId_componentId_key" ON "PortalOfferingChoice"("offeringId", "componentId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalOfferingHelp_offeringId_publicationId_key" ON "PortalOfferingHelp"("offeringId", "publicationId");

-- AddForeignKey
ALTER TABLE "PortalOffering" ADD CONSTRAINT "PortalOffering_relatedEntityId_fkey" FOREIGN KEY ("relatedEntityId") REFERENCES "CatalogueEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "PortalOffering"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingAudience" ADD CONSTRAINT "PortalOfferingAudience_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "PortalOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingAudience" ADD CONSTRAINT "PortalOfferingAudience_organizationPortalId_fkey" FOREIGN KEY ("organizationPortalId") REFERENCES "OrganizationPortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingChoice" ADD CONSTRAINT "PortalOfferingChoice_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "PortalOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingChoice" ADD CONSTRAINT "PortalOfferingChoice_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ProductVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingChoice" ADD CONSTRAINT "PortalOfferingChoice_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "CatalogueEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingHelp" ADD CONSTRAINT "PortalOfferingHelp_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "PortalOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOfferingHelp" ADD CONSTRAINT "PortalOfferingHelp_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "PortalPublication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

