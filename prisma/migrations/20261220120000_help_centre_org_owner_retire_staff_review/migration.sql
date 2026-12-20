-- Organisation catalogue fields matching Create Product.
ALTER TABLE "CustomerOrganization" ADD COLUMN "description" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CustomerOrganization" ADD COLUMN "ownerUserId" TEXT;
CREATE INDEX "CustomerOrganization_ownerUserId_idx" ON "CustomerOrganization"("ownerUserId");
ALTER TABLE "CustomerOrganization" ADD CONSTRAINT "CustomerOrganization_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Keep every service desk private without the retired staff-review row.
CREATE OR REPLACE FUNCTION portal_guard_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.type = 'SERVICE_DESK' AND NEW.visibility <> 'PRIVATE' THEN
    RAISE EXCEPTION 'A service desk requires a private workspace' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS portal_review_members ON "WorkspaceMembership";
DROP FUNCTION IF EXISTS portal_guard_membership();

ALTER TABLE "PortalStaffReview" DROP CONSTRAINT IF EXISTS "PortalStaffReview_workspaceId_fkey";
DROP TABLE IF EXISTS "PortalStaffReview";
