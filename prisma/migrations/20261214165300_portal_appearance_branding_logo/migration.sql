-- AlterEnum: add PORTAL to StoredFileOwnerType for portal logo storage (Q796.10)
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'PORTAL';

-- Normalize WorkspacePortal.branding JSON to versioned contract (Q796.9)
UPDATE "WorkspacePortal"
SET "branding" = jsonb_set(
  CASE
    WHEN jsonb_typeof("branding") = 'object' THEN "branding"
    ELSE '{}'::jsonb
  END,
  '{version}',
  '1'::jsonb,
  true
)
WHERE COALESCE(("branding"->>'version')::int, 0) < 1;
