-- Prisma runs this data migration once per installation. The migration record
-- fixes the same cutover for retries. No password, session or PAT is changed.
DO $$
DECLARE
  cutoff timestamp;
  affected bigint;
BEGIN
  -- Empty shadow databases may replay SQL without the migration ledger.
  IF NOT EXISTS (SELECT 1 FROM "PasswordToken") THEN
    RETURN;
  END IF;
  SELECT min(started_at) AT TIME ZONE 'UTC' INTO STRICT cutoff
  FROM "_prisma_migrations"
  WHERE migration_name = '20261222183000_invalidate_outstanding_account_links';
  IF cutoff IS NULL THEN
    RAISE EXCEPTION 'Missing migration start time for account link cutover';
  END IF;

  UPDATE "PasswordToken"
  SET "used" = true, "usedAt" = cutoff
  WHERE "purpose" IN ('ACCOUNT_ACTIVATION', 'PASSWORD_RESET')
    AND "used" = false AND "expiresAt" > cutoff AND "createdAt" <= cutoff;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RAISE NOTICE 'Invalidated % outstanding account links', affected;
END $$;
