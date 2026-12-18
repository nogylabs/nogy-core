CREATE TABLE "PortalAuthReturnState" (
 "hash" TEXT PRIMARY KEY,
 "portalId" TEXT NOT NULL REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE,
 "host" TEXT NOT NULL,
 "emailHash" TEXT NOT NULL,
 "destination" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PortalAuthReturnState_expiresAt_idx" ON "PortalAuthReturnState"("expiresAt");
