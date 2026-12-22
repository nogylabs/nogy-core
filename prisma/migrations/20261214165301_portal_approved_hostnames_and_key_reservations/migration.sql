-- AlterTable PortalPolicy: approvedHostnames (Q796.11)
ALTER TABLE "PortalPolicy" ADD COLUMN "approvedHostnames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable PortalKeyReservation (Q796.4)
CREATE TABLE "PortalKeyReservation" (
    "id" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "portalId" TEXT,
    "workspaceId" TEXT,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "PortalKeyReservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PortalKeyReservation_publicKey_key" ON "PortalKeyReservation"("publicKey");

-- Backfill reservations from live portal keys.
-- Empty databases apply this folder before WorkspacePortal.publicKey exists.
-- The later portal_redirect_key migration adds that column; there are no keys to copy yet.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'WorkspacePortal'
      AND column_name = 'publicKey'
  ) THEN
    INSERT INTO "PortalKeyReservation" ("id", "publicKey", "portalId", "workspaceId", "reservedAt")
    SELECT md5(random()::text || clock_timestamp()::text || p."id"), p."publicKey", p."id", p."workspaceId", CURRENT_TIMESTAMP
    FROM "WorkspacePortal" p
    WHERE p."publicKey" IS NOT NULL
    ON CONFLICT ("publicKey") DO NOTHING;
  END IF;
END $$;
