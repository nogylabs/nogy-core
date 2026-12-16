-- NG-733: nullable leases. Existing rows stay valid. Old worker code does not write these columns.
--
-- Portable note (NGDEV-805 / NGB-122): do NOT CREATE ROLE here.
-- Managed PostgreSQL and restricted tenant logins lack CREATEROLE.
-- Workers use the same application DATABASE_URL / tenant role.
-- Legacy cluster role nogira_worker is removed by 20261211181000 when present.
-- IF NOT EXISTS: safe if a prior attempt applied DDL then failed on CREATE ROLE
-- outside a transaction (not observed on Civo qa-tenant-a; columns were absent).

ALTER TABLE "DomainEvent" ADD COLUMN IF NOT EXISTS "dispatchLeaseOwner" TEXT;
ALTER TABLE "DomainEvent" ADD COLUMN IF NOT EXISTS "dispatchLeaseExpiresAt" TIMESTAMP(3);

ALTER TABLE "NotificationJob" ADD COLUMN IF NOT EXISTS "leaseOwner" TEXT;
ALTER TABLE "NotificationJob" ADD COLUMN IF NOT EXISTS "leaseExpiresAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "NotificationJob_leaseExpiresAt_idx" ON "NotificationJob"("leaseExpiresAt");
