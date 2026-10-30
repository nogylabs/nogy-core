-- NG-734-P9: atomic per-workspace activity key counter
CREATE TABLE "WorkspaceActivityCounter" (
    "workspaceId" TEXT NOT NULL,
    "lastNumber" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceActivityCounter_pkey" PRIMARY KEY ("workspaceId")
);

ALTER TABLE "WorkspaceActivityCounter"
  ADD CONSTRAINT "WorkspaceActivityCounter_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: for each workspace W with slug S, lastNumber = max N over ALL Activity.key matching ^S-[0-9]+$
-- (global floor — Activity.key is @unique). Archived rows included. Empty → 0.
INSERT INTO "WorkspaceActivityCounter" ("workspaceId", "lastNumber", "updatedAt")
SELECT
  w."id",
  COALESCE((
    SELECT MAX(
      CAST(substring(a."key" FROM length(w."slug") + 2) AS BIGINT)
    )
    FROM "Activity" a
    WHERE a."key" ~ ('^' || w."slug" || '-[0-9]+$')
  ), 0),
  CURRENT_TIMESTAMP
FROM "Workspace" w;
