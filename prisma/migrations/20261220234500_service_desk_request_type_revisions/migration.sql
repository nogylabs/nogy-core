BEGIN;
-- AlterTable
ALTER TABLE "WorkspacePortal" ADD COLUMN     "documentationDescription" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "supportDescription" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "PortalRequestType" ADD COLUMN     "activityTypeId" TEXT,
ADD COLUMN     "creatorId" TEXT,
ADD COLUMN     "defaultAgentId" TEXT,
ADD COLUMN     "description" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "fields" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "icon" TEXT NOT NULL DEFAULT 'LifeBuoy',
ALTER COLUMN "formId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN     "sourceRevision" INTEGER,
ADD COLUMN     "submissionKey" TEXT;

-- CreateTable
CREATE TABLE "PortalRequestGroup" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "icon" TEXT NOT NULL,

    CONSTRAINT "PortalRequestGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalRequestMembership" (
    "typeId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,

    CONSTRAINT "PortalRequestMembership_pkey" PRIMARY KEY ("typeId","groupId")
);

-- CreateTable
CREATE TABLE "PortalRequestRevision" (
    "typeId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalRequestRevision_pkey" PRIMARY KEY ("typeId","revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalRequestGroup_portalId_name_key" ON "PortalRequestGroup"("portalId", "name");

-- CreateIndex
CREATE INDEX "PortalRequestMembership_groupId_idx" ON "PortalRequestMembership"("groupId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_submissionKey_key" ON "ServiceRequest"("submissionKey");

-- AddForeignKey
ALTER TABLE "PortalRequestGroup" ADD CONSTRAINT "PortalRequestGroup_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRequestMembership" ADD CONSTRAINT "PortalRequestMembership_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "PortalRequestType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRequestMembership" ADD CONSTRAINT "PortalRequestMembership_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PortalRequestGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRequestRevision" ADD CONSTRAINT "PortalRequestRevision_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "PortalRequestType"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Preserve desk identities, answers and the existing customer action allowlist.
INSERT INTO "PortalRequestGroup" (id,"portalId",name,icon)
SELECT gen_random_uuid()::text,"portalId",category,'Folder'
FROM "PortalRequestType" WHERE trim(category) <> '' GROUP BY "portalId",category;
INSERT INTO "PortalRequestMembership" ("typeId","groupId")
SELECT r.id,g.id FROM "PortalRequestType" r JOIN "PortalRequestGroup" g
ON g."portalId"=r."portalId" AND g.name=r.category;

UPDATE "PortalRequestType" r SET "activityTypeId"=f."activityTypeId",
  "creatorId"=f."defaultCreatorUserId", "defaultAgentId"=f."defaultAssigneeUserId",
  enabled=r.enabled AND f.status='PUBLISHED' AND f.access='INTERNAL'
    AND f."configVersion"=r."approvedConfigVersion" AND f."defaultCreatorUserId" IS NOT NULL,
  fields=COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'fieldId',d."fieldId",'label',coalesce(d.label,''),'helpText',coalesce(d."helpText",''),
    'required',d.required,'optionIds',coalesce((SELECT jsonb_agg(o."optionId" ORDER BY o.position)
      FROM "ActivityFormFieldOption" o WHERE o."formFieldId"=d.id),'[]'::jsonb))
    ORDER BY d.position) FROM "ActivityFormField" d WHERE d."formId"=f.id),'[]'::jsonb)
FROM "ActivityForm" f JOIN "WorkspacePortal" p ON p."workspaceId"=f."workspaceId"
WHERE r."formId"=f.id AND p.id=r."portalId";
UPDATE "PortalRequestType" SET enabled=false WHERE "activityTypeId" IS NULL;
INSERT INTO "PortalRequestRevision" ("typeId",revision,config) SELECT id,revision,to_jsonb(r)
FROM "PortalRequestType" r;
-- Older submissions keep their own sourceConfigVersion and publicAnswers.
-- A desk has one stable documentation address independent of support renames.
DO $$
DECLARE d record; candidate text;
BEGIN
  FOR d IN SELECT * FROM "WorkspacePortal" WHERE type='SERVICE_DESK' AND "archivedAt" IS NULL ORDER BY id LOOP
    candidate := d.slug;
    IF candidate IN ('support','docs','articles','search','sign-in','help','tree','files','login','requests','new','mine','o','preview','assets') THEN
      candidate := 'desk-' || candidate;
    END IF;
    WHILE EXISTS (SELECT 1 FROM "PortalSlugReservation" WHERE directory='DOCUMENTATION' AND "normalizedSlug"=candidate)
       OR EXISTS (SELECT 1 FROM "WorkspacePortal" WHERE type='DOCUMENTATION' AND slug=candidate) LOOP
      candidate := left(d.slug,60) || '-desk-' || left(gen_random_uuid()::text,8);
    END LOOP;
    INSERT INTO "PortalSlugReservation" (id,directory,"normalizedSlug","portalId","workspaceId")
    VALUES(gen_random_uuid()::text,'DOCUMENTATION',candidate,d.id,d."workspaceId");
  END LOOP;
END $$;
COMMIT;
