-- NG-759-P12 — direct Workspace ↔ Component association
CREATE TABLE "WorkspaceComponent" (
    "workspaceId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceComponent_pkey" PRIMARY KEY ("workspaceId","componentId")
);

CREATE INDEX "WorkspaceComponent_componentId_idx" ON "WorkspaceComponent"("componentId");

ALTER TABLE "WorkspaceComponent" ADD CONSTRAINT "WorkspaceComponent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceComponent" ADD CONSTRAINT "WorkspaceComponent_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "CatalogueComponent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
