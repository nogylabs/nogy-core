-- NG-775: Ops / Business Development / Marketing workspace types (DEVELOPMENT-parity templates)
DO $$ BEGIN
  ALTER TYPE "WorkspaceType" ADD VALUE 'OPS';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "WorkspaceType" ADD VALUE 'BIZ_DEV';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "WorkspaceType" ADD VALUE 'MARKETING';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
