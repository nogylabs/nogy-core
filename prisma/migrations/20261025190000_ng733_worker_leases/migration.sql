-- NG-733: nullable leases. Existing rows stay valid. Old worker code does not write these columns.
ALTER TABLE "DomainEvent" ADD COLUMN "dispatchLeaseOwner" TEXT;
ALTER TABLE "DomainEvent" ADD COLUMN "dispatchLeaseExpiresAt" TIMESTAMP(3);

ALTER TABLE "NotificationJob" ADD COLUMN "leaseOwner" TEXT;
ALTER TABLE "NotificationJob" ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);

CREATE INDEX "NotificationJob_leaseExpiresAt_idx" ON "NotificationJob"("leaseExpiresAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nogira_worker') THEN
    CREATE ROLE nogira_worker LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO nogira_worker;
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO nogira_worker', current_database());
END
$$;

GRANT SELECT, UPDATE ON TABLE "DomainEvent" TO nogira_worker;
GRANT SELECT, INSERT, UPDATE ON TABLE "NotificationJob" TO nogira_worker;
GRANT SELECT ON TABLE
  "Workspace",
  "User",
  "WorkspaceMembership",
  "Board",
  "SprintActivity",
  "Activity",
  "ActivityType",
  "InstanceSettings",
  "NotificationScheme",
  "NotificationRule"
TO nogira_worker;
