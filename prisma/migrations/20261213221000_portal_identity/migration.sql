-- CreateTable
CREATE TABLE "PortalContact" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "linkedUserId" TEXT,

    CONSTRAINT "PortalContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalGrant" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PortalGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalChallenge" (
    "id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "grantVersion" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "mailCipher" TEXT,
    "sendAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PortalChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalSession" (
    "hash" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "grantVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "idleUntil" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PortalSession_pkey" PRIMARY KEY ("hash")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalContact_email_key" ON "PortalContact"("email");

-- CreateIndex
CREATE UNIQUE INDEX "PortalContact_linkedUserId_key" ON "PortalContact"("linkedUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalGrant_portalId_contactId_kind_key" ON "PortalGrant"("portalId", "contactId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "PortalChallenge_grantId_key" ON "PortalChallenge"("grantId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalChallenge_hash_key" ON "PortalChallenge"("hash");

-- CreateIndex
CREATE INDEX "PortalChallenge_sendAfter_idx" ON "PortalChallenge"("sendAfter");

-- CreateIndex
CREATE INDEX "PortalSession_grantId_expiresAt_idx" ON "PortalSession"("grantId", "expiresAt");

-- AddForeignKey
ALTER TABLE "PortalContact" ADD CONSTRAINT "PortalContact_linkedUserId_fkey" FOREIGN KEY ("linkedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalGrant" ADD CONSTRAINT "PortalGrant_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalGrant" ADD CONSTRAINT "PortalGrant_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "PortalContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalChallenge" ADD CONSTRAINT "PortalChallenge_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "PortalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSession" ADD CONSTRAINT "PortalSession_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "PortalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

