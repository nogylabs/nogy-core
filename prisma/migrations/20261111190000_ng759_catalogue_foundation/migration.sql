-- NG-759 / NGF-045 — shared catalogue foundation (additive)

CREATE TYPE "ProductVersionStatus" AS ENUM ('PLANNED', 'RELEASED', 'ARCHIVED');

CREATE TABLE "CatalogueProduct" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogueProduct_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CatalogueService" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogueService_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CatalogueComponent" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogueComponent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductVersion" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNormalized" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "ProductVersionStatus" NOT NULL DEFAULT 'PLANNED',
    "startDate" TIMESTAMP(3),
    "plannedReleaseDate" TIMESTAMP(3),
    "actualReleaseDate" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductService" (
    "productId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductService_pkey" PRIMARY KEY ("productId","serviceId")
);

CREATE TABLE "ProductComponent" (
    "productId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductComponent_pkey" PRIMARY KEY ("productId","componentId")
);

CREATE TABLE "ServiceComponent" (
    "serviceId" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceComponent_pkey" PRIMARY KEY ("serviceId","componentId")
);

CREATE TABLE "WorkspaceProduct" (
    "workspaceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceProduct_pkey" PRIMARY KEY ("workspaceId","productId")
);

CREATE TABLE "WorkspaceService" (
    "workspaceId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceService_pkey" PRIMARY KEY ("workspaceId","serviceId")
);

CREATE TABLE "CatalogueProductEditor" (
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueProductEditor_pkey" PRIMARY KEY ("productId","userId")
);

CREATE TABLE "CatalogueServiceEditor" (
    "serviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueServiceEditor_pkey" PRIMARY KEY ("serviceId","userId")
);

CREATE TABLE "CatalogueComponentEditor" (
    "componentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueComponentEditor_pkey" PRIMARY KEY ("componentId","userId")
);

CREATE UNIQUE INDEX "CatalogueProduct_nameNormalized_key" ON "CatalogueProduct"("nameNormalized");
CREATE INDEX "CatalogueProduct_archivedAt_idx" ON "CatalogueProduct"("archivedAt");
CREATE INDEX "CatalogueProduct_ownerUserId_idx" ON "CatalogueProduct"("ownerUserId");

CREATE UNIQUE INDEX "CatalogueService_nameNormalized_key" ON "CatalogueService"("nameNormalized");
CREATE INDEX "CatalogueService_archivedAt_idx" ON "CatalogueService"("archivedAt");
CREATE INDEX "CatalogueService_ownerUserId_idx" ON "CatalogueService"("ownerUserId");

CREATE UNIQUE INDEX "CatalogueComponent_nameNormalized_key" ON "CatalogueComponent"("nameNormalized");
CREATE INDEX "CatalogueComponent_archivedAt_idx" ON "CatalogueComponent"("archivedAt");
CREATE INDEX "CatalogueComponent_ownerUserId_idx" ON "CatalogueComponent"("ownerUserId");

CREATE UNIQUE INDEX "ProductVersion_productId_nameNormalized_key" ON "ProductVersion"("productId", "nameNormalized");
CREATE INDEX "ProductVersion_productId_status_idx" ON "ProductVersion"("productId", "status");
CREATE INDEX "ProductVersion_archivedAt_idx" ON "ProductVersion"("archivedAt");

CREATE INDEX "ProductService_serviceId_idx" ON "ProductService"("serviceId");
CREATE INDEX "ProductComponent_componentId_idx" ON "ProductComponent"("componentId");
CREATE INDEX "ServiceComponent_componentId_idx" ON "ServiceComponent"("componentId");
CREATE INDEX "WorkspaceProduct_productId_idx" ON "WorkspaceProduct"("productId");
CREATE INDEX "WorkspaceService_serviceId_idx" ON "WorkspaceService"("serviceId");
CREATE INDEX "CatalogueProductEditor_userId_idx" ON "CatalogueProductEditor"("userId");
CREATE INDEX "CatalogueServiceEditor_userId_idx" ON "CatalogueServiceEditor"("userId");
CREATE INDEX "CatalogueComponentEditor_userId_idx" ON "CatalogueComponentEditor"("userId");

ALTER TABLE "CatalogueProduct" ADD CONSTRAINT "CatalogueProduct_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogueProduct" ADD CONSTRAINT "CatalogueProduct_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CatalogueService" ADD CONSTRAINT "CatalogueService_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogueService" ADD CONSTRAINT "CatalogueService_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CatalogueComponent" ADD CONSTRAINT "CatalogueComponent_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogueComponent" ADD CONSTRAINT "CatalogueComponent_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogueProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProductService" ADD CONSTRAINT "ProductService_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogueProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductService" ADD CONSTRAINT "ProductService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "CatalogueService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductComponent" ADD CONSTRAINT "ProductComponent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogueProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductComponent" ADD CONSTRAINT "ProductComponent_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "CatalogueComponent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ServiceComponent" ADD CONSTRAINT "ServiceComponent_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "CatalogueService"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceComponent" ADD CONSTRAINT "ServiceComponent_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "CatalogueComponent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceProduct" ADD CONSTRAINT "WorkspaceProduct_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceProduct" ADD CONSTRAINT "WorkspaceProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogueProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceService" ADD CONSTRAINT "WorkspaceService_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceService" ADD CONSTRAINT "WorkspaceService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "CatalogueService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CatalogueProductEditor" ADD CONSTRAINT "CatalogueProductEditor_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogueProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogueProductEditor" ADD CONSTRAINT "CatalogueProductEditor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CatalogueServiceEditor" ADD CONSTRAINT "CatalogueServiceEditor_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "CatalogueService"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogueServiceEditor" ADD CONSTRAINT "CatalogueServiceEditor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CatalogueComponentEditor" ADD CONSTRAINT "CatalogueComponentEditor_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "CatalogueComponent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogueComponentEditor" ADD CONSTRAINT "CatalogueComponentEditor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
