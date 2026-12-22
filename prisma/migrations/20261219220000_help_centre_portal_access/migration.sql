-- Service Desk Portal access and browser-bound Help Centre returns.
-- Reuses G3 session tables. Does not drop requireCustomerApproval, PortalGrant or PortalAccessRequest.

CREATE TYPE "HelpCentrePortalAccess" AS ENUM ('PUBLIC', 'OPEN', 'RESTRICTED');

ALTER TABLE "WorkspacePortal" ADD COLUMN "portalAccess" "HelpCentrePortalAccess" NOT NULL DEFAULT 'OPEN';

UPDATE "WorkspacePortal" SET "portalAccess" = 'RESTRICTED' WHERE "requireCustomerApproval" = true;

ALTER TABLE "HelpCentreAuthReturnState" ADD COLUMN "browserHash" TEXT NOT NULL DEFAULT '';
