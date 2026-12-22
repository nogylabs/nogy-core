-- Installation customer session for Help Centre paths. Existing portal-scoped session tables stay.

CREATE TABLE "HelpCentreCustomerSession" (
    "hash" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "idleUntil" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "HelpCentreCustomerSession_pkey" PRIMARY KEY ("hash")
);

CREATE TABLE "HelpCentreCustomerChallenge" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "mailCipher" TEXT,
    "sendAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "HelpCentreCustomerChallenge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HelpCentreAuthReturnState" (
    "hash" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "HelpCentreAuthReturnState_pkey" PRIMARY KEY ("hash")
);

CREATE TABLE "HelpCentreStaffExchange" (
    "hash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    CONSTRAINT "HelpCentreStaffExchange_pkey" PRIMARY KEY ("hash")
);

CREATE INDEX "HelpCentreCustomerSession_contactId_expiresAt_idx" ON "HelpCentreCustomerSession"("contactId", "expiresAt");
CREATE UNIQUE INDEX "HelpCentreCustomerChallenge_contactId_key" ON "HelpCentreCustomerChallenge"("contactId");
CREATE UNIQUE INDEX "HelpCentreCustomerChallenge_hash_key" ON "HelpCentreCustomerChallenge"("hash");
CREATE INDEX "HelpCentreCustomerChallenge_sendAfter_idx" ON "HelpCentreCustomerChallenge"("sendAfter");
CREATE INDEX "HelpCentreAuthReturnState_expiresAt_idx" ON "HelpCentreAuthReturnState"("expiresAt");
CREATE INDEX "HelpCentreStaffExchange_expiresAt_idx" ON "HelpCentreStaffExchange"("expiresAt");

ALTER TABLE "HelpCentreCustomerSession" ADD CONSTRAINT "HelpCentreCustomerSession_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "PortalContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HelpCentreCustomerChallenge" ADD CONSTRAINT "HelpCentreCustomerChallenge_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "PortalContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
