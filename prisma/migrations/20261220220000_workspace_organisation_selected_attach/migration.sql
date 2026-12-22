BEGIN;

CREATE TEMP TABLE all_restricted AS
SELECT w.id
FROM "Workspace" w
WHERE w."organisationScope" = 'ALL'
  AND EXISTS (
    SELECT 1 FROM "WorkspacePortal" p
    WHERE p."workspaceId" = w.id
      AND p."archivedAt" IS NULL
      AND p."portalAccess" = 'RESTRICTED'
  );

CREATE TEMP TABLE all_open AS
SELECT w.id
FROM "Workspace" w
WHERE w."organisationScope" = 'ALL'
  AND w.id NOT IN (SELECT id FROM all_restricted);

DELETE FROM "WorkspaceOrganisation"
WHERE "workspaceId" IN (SELECT id FROM all_restricted);

CREATE TEMP TABLE all_exclusions AS
SELECT wo."workspaceId", wo."organizationId"
FROM "WorkspaceOrganisation" wo
JOIN all_open a ON a.id = wo."workspaceId";

DELETE FROM "WorkspaceOrganisation"
WHERE "workspaceId" IN (SELECT id FROM all_open);

INSERT INTO "WorkspaceOrganisation" ("workspaceId", "organizationId")
SELECT a.id, o.id
FROM all_open a
CROSS JOIN "CustomerOrganization" o
WHERE o."catalogueKey" IS NOT NULL
  AND o."disabledAt" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM all_exclusions e
    WHERE e."workspaceId" = a.id AND e."organizationId" = o.id
  );

UPDATE "Workspace"
SET "organisationScope" = 'SELECTED'
WHERE id IN (SELECT id FROM all_restricted)
   OR id IN (SELECT id FROM all_open);

UPDATE "OrganizationPortal" op
SET enabled = false
FROM "WorkspacePortal" p
WHERE op."portalId" = p.id
  AND p."workspaceId" IN (SELECT id FROM all_restricted);

UPDATE "OrganizationPortal" op
SET enabled = false
FROM "WorkspacePortal" p
WHERE op."portalId" = p.id
  AND p."workspaceId" IN (SELECT id FROM all_open)
  AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceOrganisation" wo
    WHERE wo."workspaceId" = p."workspaceId"
      AND wo."organizationId" = op."organizationId"
  );

INSERT INTO "OrganizationPortal" ("id", "portalId", "organizationId", "brandName")
SELECT gen_random_uuid()::text, p.id, o.id, o.name
FROM all_open a
JOIN "WorkspacePortal" p ON p."workspaceId" = a.id AND p."archivedAt" IS NULL AND p.type IN ('SERVICE_DESK', 'DOCUMENTATION')
JOIN "WorkspaceOrganisation" wo ON wo."workspaceId" = a.id
JOIN "CustomerOrganization" o ON o.id = wo."organizationId"
ON CONFLICT ("portalId", "organizationId") DO UPDATE SET enabled = true;

COMMIT;
