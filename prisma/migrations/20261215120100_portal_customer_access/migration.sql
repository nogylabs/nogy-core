BEGIN;
ALTER TABLE "WorkspacePortal" ADD COLUMN "requireCustomerApproval" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "PortalAccessRequest" (
  "portalId" TEXT NOT NULL REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "contactId" TEXT NOT NULL REFERENCES "PortalContact"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','APPROVED','REJECTED')),
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMP(3),
  "decidedBy" TEXT,
  PRIMARY KEY ("portalId", "contactId")
);
CREATE INDEX "PortalAccessRequest_portalId_status_requestedAt_idx" ON "PortalAccessRequest"("portalId","status","requestedAt");
-- A personal request remains scoped to one portal via its mandatory request type.
ALTER TABLE "ServiceRequest" ALTER COLUMN "organizationPortalId" DROP NOT NULL,
  ADD CONSTRAINT "ServiceRequest_individual_owner_only" CHECK ("organizationPortalId" IS NOT NULL OR "visibility" = 'OWN');
COMMIT;
