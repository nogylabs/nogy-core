-- CreateEnum
CREATE TYPE "PortalType" AS ENUM ('DOCUMENTATION', 'SERVICE_DESK');

-- CreateEnum
CREATE TYPE "PortalMode" AS ENUM ('RESTRICTED', 'PUBLIC', 'CUSTOMER');

-- CreateTable
CREATE TABLE "PortalPolicy" (
    "id" TEXT NOT NULL DEFAULT 'INSTANCE',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "ingressMode" TEXT NOT NULL DEFAULT 'EXTERNAL',
    "dnsTarget" TEXT,
    "permittedSuffixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reservedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxPortals" INTEGER NOT NULL DEFAULT 10,
    "maxDomains" INTEGER NOT NULL DEFAULT 10,
    "proofTtlSeconds" INTEGER NOT NULL DEFAULT 86400,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PortalPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspacePortal" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "type" "PortalType" NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "mode" "PortalMode" NOT NULL,
    "desiredEnabled" BOOLEAN NOT NULL DEFAULT false,
    "branding" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "publishedEpoch" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "WorkspacePortal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalDomain" (
    "id" TEXT NOT NULL,
    "portalId" TEXT,
    "hostnameAscii" TEXT NOT NULL,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "challengeHash" TEXT,
    "challengeGeneration" INTEGER NOT NULL DEFAULT 1,
    "proofValidUntil" TIMESTAMP(3),
    "routingState" TEXT NOT NULL DEFAULT 'PENDING',
    "tlsState" TEXT NOT NULL DEFAULT 'PENDING',
    "checkedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "detachedAt" TIMESTAMP(3),

    CONSTRAINT "PortalDomain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePortal_workspaceId_slug_key" ON "WorkspacePortal"("workspaceId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "PortalDomain_hostnameAscii_key" ON "PortalDomain"("hostnameAscii");

-- CreateIndex
CREATE INDEX "PortalDomain_portalId_idx" ON "PortalDomain"("portalId");

-- AddForeignKey
ALTER TABLE "WorkspacePortal" ADD CONSTRAINT "WorkspacePortal_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalDomain" ADD CONSTRAINT "PortalDomain_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE SET NULL ON UPDATE CASCADE;


CREATE UNIQUE INDEX "PortalDomain_attached_primary_key"
  ON "PortalDomain" ("portalId") WHERE "primary" AND "detachedAt" IS NULL;
ALTER TABLE "PortalPolicy" ADD CONSTRAINT "PortalPolicy_singleton" CHECK ("id" = 'INSTANCE');
INSERT INTO "PortalPolicy" ("id") VALUES ('INSTANCE');
