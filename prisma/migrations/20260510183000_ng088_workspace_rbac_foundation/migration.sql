-- NG-088 Phase 1: workspace owner, visibility, lifecycle; Permission + WorkspaceRolePermission; WorkspaceRole rename;
-- Board.ownerUserId; no authorization enforcement in app layer (separate plans).

-- CreateEnum
CREATE TYPE "WorkspaceVisibility" AS ENUM ('OPEN', 'PRIVATE');

-- CreateEnum
CREATE TYPE "WorkspaceLifecycleStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable Workspace
ALTER TABLE "Workspace" ADD COLUMN "ownerUserId" TEXT;
ALTER TABLE "Workspace" ADD COLUMN "visibility" "WorkspaceVisibility";
ALTER TABLE "Workspace" ADD COLUMN "lifecycleStatus" "WorkspaceLifecycleStatus";

UPDATE "Workspace" SET "visibility" = 'OPEN'::"WorkspaceVisibility" WHERE "visibility" IS NULL;
UPDATE "Workspace" SET "lifecycleStatus" = 'ACTIVE'::"WorkspaceLifecycleStatus" WHERE "lifecycleStatus" IS NULL;

UPDATE "Workspace"
SET "ownerUserId" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC LIMIT 1)
WHERE "ownerUserId" IS NULL
  AND EXISTS (SELECT 1 FROM "User");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Workspace" WHERE "ownerUserId" IS NULL) THEN
    RAISE EXCEPTION 'NG-088 migration: Workspace rows exist without ownerUserId and no User row to assign — fix data or seed a User first';
  END IF;
END $$;

ALTER TABLE "Workspace" ALTER COLUMN "ownerUserId" SET NOT NULL;
ALTER TABLE "Workspace" ALTER COLUMN "visibility" SET NOT NULL;
ALTER TABLE "Workspace" ALTER COLUMN "lifecycleStatus" SET NOT NULL;

ALTER TABLE "Workspace" ALTER COLUMN "visibility" SET DEFAULT 'OPEN'::"WorkspaceVisibility";
ALTER TABLE "Workspace" ALTER COLUMN "lifecycleStatus" SET DEFAULT 'ACTIVE'::"WorkspaceLifecycleStatus";

ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Workspace_ownerUserId_idx" ON "Workspace"("ownerUserId");

-- Rename WorkspaceRole enum labels (ADMIN→MANAGER, USER→MEMBER; GUEST unchanged)
ALTER TYPE "WorkspaceRole" RENAME VALUE 'ADMIN' TO 'MANAGER';
ALTER TYPE "WorkspaceRole" RENAME VALUE 'USER' TO 'MEMBER';

-- CreateTable Permission
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Permission_code_key" ON "Permission"("code");

CREATE INDEX "Permission_category_idx" ON "Permission"("category");

-- CreateTable WorkspaceRolePermission
CREATE TABLE "WorkspaceRolePermission" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL,
    "permissionId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceRolePermission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkspaceRolePermission_workspaceId_role_permissionId_key" ON "WorkspaceRolePermission"("workspaceId", "role", "permissionId");

CREATE INDEX "WorkspaceRolePermission_workspaceId_idx" ON "WorkspaceRolePermission"("workspaceId");

CREATE INDEX "WorkspaceRolePermission_permissionId_idx" ON "WorkspaceRolePermission"("permissionId");

ALTER TABLE "WorkspaceRolePermission" ADD CONSTRAINT "WorkspaceRolePermission_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceRolePermission" ADD CONSTRAINT "WorkspaceRolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable Board — nullable metadata owner (NG-088 Critical 6)
ALTER TABLE "Board" ADD COLUMN "ownerUserId" TEXT;

CREATE INDEX "Board_ownerUserId_idx" ON "Board"("ownerUserId");

ALTER TABLE "Board" ADD CONSTRAINT "Board_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
