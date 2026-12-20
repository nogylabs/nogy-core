-- One matching portal per eligible workspace, directory-scoped slugs, disposable LOCAL/DEV extras.

DO $$
DECLARE
  unexpected integer;
BEGIN
  SELECT count(*) INTO unexpected
  FROM "WorkspacePortal" p
  JOIN "Workspace" w ON w.id = p."workspaceId"
  WHERE w.type NOT IN ('DOCUMENTATION', 'SERVICE_DESK')
     OR p.type::text <> w.type::text;
  IF unexpected > 0 THEN
    RAISE EXCEPTION 'help_centre_workspace_registry: mismatched or ineligible portals: %', unexpected;
  END IF;

  SELECT count(*) INTO unexpected
  FROM (
    SELECT p.id
    FROM "WorkspacePortal" p
    JOIN "Workspace" w ON w.id = p."workspaceId"
    WHERE w.type IN ('DOCUMENTATION', 'SERVICE_DESK')
      AND p.id NOT IN (
        SELECT DISTINCT ON (p2."workspaceId") p2.id
        FROM "WorkspacePortal" p2
        JOIN "Workspace" w2 ON w2.id = p2."workspaceId"
        WHERE w2.type IN ('DOCUMENTATION', 'SERVICE_DESK')
        ORDER BY p2."workspaceId",
          (p2."publicKey" IS NOT NULL) DESC,
          (SELECT count(*) FROM "PortalPublication" x WHERE x."portalId" = p2.id) DESC,
          (SELECT count(*) FROM "PortalRequestType" x WHERE x."portalId" = p2.id) DESC,
          (SELECT count(*) FROM "PortalGrant" x WHERE x."portalId" = p2.id) DESC,
          (SELECT count(*) FROM "OrganizationPortal" x WHERE x."portalId" = p2.id) DESC,
          p2.slug
      )
  ) extras
  JOIN "WorkspacePortal" p ON p.id = extras.id
  WHERE (SELECT count(*) FROM "PortalPublication" x WHERE x."portalId" = p.id) > 0
     OR (SELECT count(*) FROM "PortalRequestType" x WHERE x."portalId" = p.id) > 0
     OR (SELECT count(*) FROM "PortalDomain" x WHERE x."portalId" = p.id) > 0
     OR (SELECT count(*) FROM "PortalGrant" x WHERE x."portalId" = p.id) > 0
     OR (SELECT count(*) FROM "PortalOffering" x WHERE x."portalId" = p.id) > 0
     OR (SELECT count(*) FROM "PortalAccessRequest" x WHERE x."portalId" = p.id) > 0
     OR EXISTS (
       SELECT 1 FROM "ServiceRequest" sr
       JOIN "PortalRequestType" rt ON rt.id = sr."requestTypeId"
       WHERE rt."portalId" = p.id
     );
  IF unexpected > 0 THEN
    RAISE EXCEPTION 'help_centre_workspace_registry: extra portal has live public content: %', unexpected;
  END IF;
END $$;

WITH keepers AS (
  SELECT DISTINCT ON (p."workspaceId") p.id
  FROM "WorkspacePortal" p
  JOIN "Workspace" w ON w.id = p."workspaceId"
  WHERE w.type IN ('DOCUMENTATION', 'SERVICE_DESK')
  ORDER BY p."workspaceId",
    (p."publicKey" IS NOT NULL) DESC,
    (SELECT count(*) FROM "PortalPublication" x WHERE x."portalId" = p.id) DESC,
    (SELECT count(*) FROM "PortalRequestType" x WHERE x."portalId" = p.id) DESC,
    (SELECT count(*) FROM "PortalGrant" x WHERE x."portalId" = p.id) DESC,
    (SELECT count(*) FROM "OrganizationPortal" x WHERE x."portalId" = p.id) DESC,
    p.slug
)
DELETE FROM "WorkspacePortal" p
USING "Workspace" w
WHERE p."workspaceId" = w.id
  AND w.type IN ('DOCUMENTATION', 'SERVICE_DESK')
  AND p.id NOT IN (SELECT id FROM keepers);

INSERT INTO "WorkspacePortal" (id, "workspaceId", type, name, slug, mode, "desiredEnabled", branding, revision, "publishedEpoch")
SELECT gen_random_uuid()::text,
       w.id,
       w.type::text::"PortalType",
       w.name,
       trim(both '-' from regexp_replace(lower(w.name), '[^a-z0-9]+', '-', 'g')),
       CASE WHEN w.type = 'DOCUMENTATION' THEN 'RESTRICTED'::"PortalMode" ELSE 'CUSTOMER'::"PortalMode" END,
       false,
       '{}'::jsonb,
       1,
       0
FROM "Workspace" w
WHERE w.type IN ('DOCUMENTATION', 'SERVICE_DESK')
  AND NOT EXISTS (SELECT 1 FROM "WorkspacePortal" p WHERE p."workspaceId" = w.id);

UPDATE "WorkspacePortal" SET slug = lower(slug);

DO $$
DECLARE
  rec record;
  candidate text;
  n integer;
BEGIN
  FOR rec IN
    SELECT p.id, p.type, p.slug, w.slug AS workspace_slug
    FROM "WorkspacePortal" p
    JOIN "Workspace" w ON w.id = p."workspaceId"
    WHERE EXISTS (
      SELECT 1 FROM "WorkspacePortal" o
      WHERE o.type = p.type AND o.slug = p.slug AND o.id <> p.id
    )
    AND NOT (
      p."publicKey" IS NOT NULL
      OR EXISTS (SELECT 1 FROM "PortalPublication" x WHERE x."portalId" = p.id)
      OR EXISTS (SELECT 1 FROM "PortalRequestType" x WHERE x."portalId" = p.id)
      OR EXISTS (SELECT 1 FROM "PortalGrant" x WHERE x."portalId" = p.id)
    )
  LOOP
    candidate := lower(rec.workspace_slug);
    IF candidate !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' OR length(candidate) > 80 THEN
      candidate := rec.slug || '-2';
    END IF;
    n := 2;
    WHILE EXISTS (
      SELECT 1 FROM "WorkspacePortal" o
      WHERE o.type = rec.type AND o.slug = candidate AND o.id <> rec.id
    ) LOOP
      candidate := left(lower(rec.workspace_slug), 70) || '-' || n::text;
      n := n + 1;
      IF n > 50 THEN
        RAISE EXCEPTION 'help_centre_workspace_registry: collision rename exhausted for portal %', rec.id;
      END IF;
    END LOOP;
    UPDATE "WorkspacePortal" SET slug = candidate WHERE id = rec.id;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM "WorkspacePortal" GROUP BY type, slug HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'help_centre_workspace_registry: directory slug collision remains after disposable rename';
  END IF;
END $$;

CREATE TABLE "PortalSlugReservation" (
    "id" TEXT NOT NULL,
    "directory" "PortalType" NOT NULL,
    "normalizedSlug" TEXT NOT NULL,
    "portalId" TEXT,
    "workspaceId" TEXT,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "PortalSlugReservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PortalSlugReservation_directory_normalizedSlug_key" ON "PortalSlugReservation"("directory", "normalizedSlug");
CREATE INDEX "PortalSlugReservation_portalId_idx" ON "PortalSlugReservation"("portalId");

INSERT INTO "PortalSlugReservation" (id, directory, "normalizedSlug", "portalId", "workspaceId")
SELECT gen_random_uuid()::text, p.type, p.slug, p.id, p."workspaceId"
FROM "WorkspacePortal" p;

DROP INDEX "WorkspacePortal_workspaceId_slug_key";
CREATE UNIQUE INDEX "WorkspacePortal_workspaceId_key" ON "WorkspacePortal"("workspaceId");
CREATE UNIQUE INDEX "WorkspacePortal_type_slug_key" ON "WorkspacePortal"("type", "slug");

ALTER TABLE "PortalSlugReservation" ADD CONSTRAINT "PortalSlugReservation_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PortalSlugReservation" ADD CONSTRAINT "PortalSlugReservation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
