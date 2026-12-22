-- G8.5: retire Service Desk Offerings configuration.
-- Preserve ServiceRequest.offeringName + offeringSelection for historical tickets.

ALTER TABLE "ServiceRequest" DROP CONSTRAINT IF EXISTS "ServiceRequest_offeringId_fkey";

ALTER TABLE "ServiceRequest" DROP COLUMN IF EXISTS "offeringId";

DROP TABLE IF EXISTS "PortalOfferingHelp";
DROP TABLE IF EXISTS "PortalOfferingChoice";
DROP TABLE IF EXISTS "PortalOfferingAudience";
DROP TABLE IF EXISTS "PortalOffering";
