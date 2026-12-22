-- AlterEnum
ALTER TYPE "FieldType" ADD VALUE 'SLA';

-- CreateTable
CREATE TABLE "PortalStaffReview" (
    "workspaceId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "approvedIds" TEXT[],
    "agentIds" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortalStaffReview_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "CustomerOrganization" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "disabledAt" TIMESTAMP(3),

    CONSTRAINT "CustomerOrganization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationPortal" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "brandName" TEXT NOT NULL,
    "sharingDefault" TEXT NOT NULL DEFAULT 'OWN',
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "OrganizationPortal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMember" (
    "organizationId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("organizationId","contactId")
);

-- CreateTable
CREATE TABLE "PortalRequestType" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "approvedConfigVersion" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "slug" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "statusMap" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PortalRequestType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalOffering" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "requestTypeId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PortalOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequest" (
    "publicRef" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "organizationPortalId" TEXT NOT NULL,
    "requesterContactId" TEXT NOT NULL,
    "requestTypeId" TEXT NOT NULL,
    "sourceConfigVersion" INTEGER NOT NULL,
    "requestHash" TEXT NOT NULL,
    "visibility" TEXT NOT NULL,
    "publicSummary" TEXT NOT NULL,
    "offeringName" TEXT,
    "publicAnswers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("publicRef")
);

-- CreateTable
CREATE TABLE "PortalMessage" (
    "id" TEXT NOT NULL,
    "requestRef" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "authorKind" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalSlaPolicy" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "business" BOOLEAN NOT NULL,
    "targets" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PortalSlaPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalSlaCycle" (
    "id" TEXT NOT NULL,
    "requestRef" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL DEFAULT 1,
    "goal" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "remainingSeconds" INTEGER NOT NULL,
    "runningFrom" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "breachedAt" TIMESTAMP(3),
    "state" TEXT NOT NULL,

    CONSTRAINT "PortalSlaCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalSlaNotice" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "PortalSlaNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerOrganization_workspaceId_normalizedName_key" ON "CustomerOrganization"("workspaceId", "normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationPortal_portalId_organizationId_key" ON "OrganizationPortal"("portalId", "organizationId");

-- CreateIndex
CREATE INDEX "OrganizationMember_contactId_revokedAt_idx" ON "OrganizationMember"("contactId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PortalRequestType_portalId_slug_key" ON "PortalRequestType"("portalId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "PortalOffering_requestTypeId_entityId_key" ON "PortalOffering"("requestTypeId", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_activityId_key" ON "ServiceRequest"("activityId");

-- CreateIndex
CREATE INDEX "ServiceRequest_organizationPortalId_visibility_updatedAt_pu_idx" ON "ServiceRequest"("organizationPortalId", "visibility", "updatedAt", "publicRef");

-- CreateIndex
CREATE INDEX "ServiceRequest_organizationPortalId_requesterContactId_upda_idx" ON "ServiceRequest"("organizationPortalId", "requesterContactId", "updatedAt", "publicRef");

-- CreateIndex
CREATE INDEX "PortalMessage_requestRef_audience_createdAt_idx" ON "PortalMessage"("requestRef", "audience", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PortalMessage_requestRef_authorKind_authorId_clientKey_key" ON "PortalMessage"("requestRef", "authorKind", "authorId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "PortalSlaPolicy_portalId_fieldId_key" ON "PortalSlaPolicy"("portalId", "fieldId");

-- CreateIndex
CREATE INDEX "PortalSlaCycle_state_dueAt_idx" ON "PortalSlaCycle"("state", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "PortalSlaCycle_requestRef_policyId_number_key" ON "PortalSlaCycle"("requestRef", "policyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PortalSlaNotice_cycleId_recipientId_kind_key" ON "PortalSlaNotice"("cycleId", "recipientId", "kind");

-- AddForeignKey
ALTER TABLE "PortalStaffReview" ADD CONSTRAINT "PortalStaffReview_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerOrganization" ADD CONSTRAINT "CustomerOrganization_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationPortal" ADD CONSTRAINT "OrganizationPortal_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationPortal" ADD CONSTRAINT "OrganizationPortal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "CustomerOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "CustomerOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "PortalContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRequestType" ADD CONSTRAINT "PortalRequestType_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRequestType" ADD CONSTRAINT "PortalRequestType_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ActivityForm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOffering" ADD CONSTRAINT "PortalOffering_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOffering" ADD CONSTRAINT "PortalOffering_requestTypeId_fkey" FOREIGN KEY ("requestTypeId") REFERENCES "PortalRequestType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalOffering" ADD CONSTRAINT "PortalOffering_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CatalogueEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_organizationPortalId_fkey" FOREIGN KEY ("organizationPortalId") REFERENCES "OrganizationPortal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_requesterContactId_fkey" FOREIGN KEY ("requesterContactId") REFERENCES "PortalContact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_requestTypeId_fkey" FOREIGN KEY ("requestTypeId") REFERENCES "PortalRequestType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalMessage" ADD CONSTRAINT "PortalMessage_requestRef_fkey" FOREIGN KEY ("requestRef") REFERENCES "ServiceRequest"("publicRef") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSlaPolicy" ADD CONSTRAINT "PortalSlaPolicy_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSlaPolicy" ADD CONSTRAINT "PortalSlaPolicy_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSlaCycle" ADD CONSTRAINT "PortalSlaCycle_requestRef_fkey" FOREIGN KEY ("requestRef") REFERENCES "ServiceRequest"("publicRef") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSlaCycle" ADD CONSTRAINT "PortalSlaCycle_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "PortalSlaPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalSlaNotice" ADD CONSTRAINT "PortalSlaNotice_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "PortalSlaCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The private workspace roster protects every native activity reader, including bulk
-- membership writers and portfolio sync. Lock the review before widening the roster.
CREATE FUNCTION portal_guard_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allowed text[];
BEGIN
  PERFORM 1 FROM "Workspace" WHERE id=NEW."workspaceId" FOR SHARE;
  SELECT "approvedIds" INTO allowed FROM "PortalStaffReview" WHERE "workspaceId"=NEW."workspaceId" FOR SHARE;
  IF FOUND AND NOT NEW."userId"=ANY(allowed) THEN
    RAISE EXCEPTION 'Review this staff member in service desk settings before granting access' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_review_members BEFORE INSERT OR UPDATE ON "WorkspaceMembership"
  FOR EACH ROW EXECUTE FUNCTION portal_guard_membership();

CREATE FUNCTION portal_guard_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    WITH RECURSIVE ancestry(desk,id,owner_id,parent_id) AS (
      SELECT r."workspaceId",w.id,
        CASE WHEN w.id=NEW.id THEN NEW."ownerUserId" ELSE w."ownerUserId" END,
        CASE WHEN w.id=NEW.id THEN NEW."parentId" ELSE w."parentId" END
        FROM "PortalStaffReview" r JOIN "Workspace" w ON w.id=r."workspaceId"
      UNION
      SELECT a.desk,w.id,CASE WHEN w.id=NEW.id THEN NEW."ownerUserId" ELSE w."ownerUserId" END,
        CASE WHEN w.id=NEW.id THEN NEW."parentId" ELSE w."parentId" END
        FROM ancestry a JOIN "Workspace" w ON w.id=a.parent_id
    )
    SELECT 1 FROM ancestry a JOIN "PortalStaffReview" r ON r."workspaceId"=a.desk
    WHERE NOT a.owner_id=ANY(r."approvedIds") OR (a.desk=NEW.id AND NEW.visibility<>'PRIVATE')
  ) THEN
    RAISE EXCEPTION 'A service desk requires its reviewed private workspace' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_review_workspace BEFORE UPDATE OF visibility,"parentId","ownerUserId" ON "Workspace"
  FOR EACH ROW EXECUTE FUNCTION portal_guard_workspace();

CREATE FUNCTION portal_guard_request_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."workspaceId"<>NEW."workspaceId" AND EXISTS(SELECT 1 FROM "ServiceRequest" WHERE "activityId"=NEW.id) THEN
    RAISE EXCEPTION 'A service request must remain in its owning workspace' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_request_workspace BEFORE UPDATE OF "workspaceId" ON "Activity"
  FOR EACH ROW EXECUTE FUNCTION portal_guard_request_move();

CREATE FUNCTION portal_guard_sla_value() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM "FieldDefinition" WHERE id=NEW."fieldId" AND type='SLA') THEN
    RAISE EXCEPTION 'SLA fields are calculated by the service clock' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_calculated_field BEFORE INSERT OR UPDATE ON "ActivityFieldValue"
  FOR EACH ROW EXECUTE FUNCTION portal_guard_sla_value();
