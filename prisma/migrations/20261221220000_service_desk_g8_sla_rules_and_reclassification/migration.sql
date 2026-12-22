-- G8: original request-type binding + reclassification audit + ordered SLA rules

ALTER TABLE "ServiceRequest" ADD COLUMN IF NOT EXISTS "originalRequestTypeId" TEXT;
ALTER TABLE "ServiceRequest" ADD COLUMN IF NOT EXISTS "originalSourceRevision" INTEGER;

UPDATE "ServiceRequest"
SET "originalRequestTypeId" = "requestTypeId",
    "originalSourceRevision" = "sourceRevision"
WHERE "originalRequestTypeId" IS NULL;

DO $$ BEGIN
  ALTER TABLE "ServiceRequest"
    ADD CONSTRAINT "ServiceRequest_originalRequestTypeId_fkey"
    FOREIGN KEY ("originalRequestTypeId") REFERENCES "PortalRequestType"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "ServiceRequest_originalRequestTypeId_idx"
  ON "ServiceRequest"("originalRequestTypeId");

CREATE TABLE IF NOT EXISTS "ServiceRequestReclassification" (
  "id" TEXT NOT NULL,
  "requestRef" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "fromRequestTypeId" TEXT NOT NULL,
  "toRequestTypeId" TEXT NOT NULL,
  "fromActivityTypeId" TEXT,
  "toActivityTypeId" TEXT,
  "fromStatusId" TEXT,
  "toStatusId" TEXT,
  "outcome" TEXT NOT NULL,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceRequestReclassification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ServiceRequestReclassification_requestRef_operationId_key"
  ON "ServiceRequestReclassification"("requestRef", "operationId");
CREATE INDEX IF NOT EXISTS "ServiceRequestReclassification_operationId_idx"
  ON "ServiceRequestReclassification"("operationId");

DO $$ BEGIN
  ALTER TABLE "ServiceRequestReclassification"
    ADD CONSTRAINT "ServiceRequestReclassification_requestRef_fkey"
    FOREIGN KEY ("requestRef") REFERENCES "ServiceRequest"("publicRef")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "PortalSlaRule" (
  "id" TEXT NOT NULL,
  "portalId" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "requestTypeIds" JSONB NOT NULL DEFAULT '[]',
  "priorityKeys" JSONB NOT NULL DEFAULT '[]',
  "organizationPortalIds" JSONB NOT NULL DEFAULT '[]',
  "responseMinutes" INTEGER,
  "resolutionMinutes" INTEGER,
  "business" BOOLEAN NOT NULL DEFAULT false,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PortalSlaRule_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PortalSlaRule_portalId_order_idx"
  ON "PortalSlaRule"("portalId", "order");

DO $$ BEGIN
  ALTER TABLE "PortalSlaRule"
    ADD CONSTRAINT "PortalSlaRule_portalId_fkey"
    FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Backfill one desk-default rule per portal that already has SLA policies and no rules yet
INSERT INTO "PortalSlaRule" (
  "id", "portalId", "order", "name", "enabled",
  "requestTypeIds", "priorityKeys", "organizationPortalIds",
  "responseMinutes", "resolutionMinutes", "business", "revision", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  p."portalId",
  1000,
  'Desk default',
  true,
  '[]'::jsonb,
  '[]'::jsonb,
  '[]'::jsonb,
  MAX(CASE WHEN p."goal" = 'FIRST_RESPONSE' THEN p."minutes" END),
  MAX(CASE WHEN p."goal" = 'RESOLUTION' THEN p."minutes" END),
  BOOL_OR(p."business"),
  1,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "PortalSlaPolicy" p
WHERE NOT EXISTS (
  SELECT 1 FROM "PortalSlaRule" r WHERE r."portalId" = p."portalId"
)
GROUP BY p."portalId";
