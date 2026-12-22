-- CreateTable
CREATE TABLE "PortalPublication" (
    "id" TEXT NOT NULL,
    "portalId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "currentGeneration" INTEGER,

    CONSTRAINT "PortalPublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalRelease" (
    "id" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "safeText" TEXT NOT NULL,
    "approvedAssetCount" INTEGER NOT NULL,
    "parentId" TEXT,
    "releasedBy" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "indexable" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PortalRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalReleaseAsset" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "PortalReleaseAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalPublication_portalId_pageId_key" ON "PortalPublication"("portalId", "pageId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalPublication_portalId_slug_key" ON "PortalPublication"("portalId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "PortalRelease_publicationId_generation_key" ON "PortalRelease"("publicationId", "generation");

-- CreateIndex
CREATE UNIQUE INDEX "PortalReleaseAsset_releaseId_linkId_key" ON "PortalReleaseAsset"("releaseId", "linkId");

-- AddForeignKey
ALTER TABLE "PortalPublication" ADD CONSTRAINT "PortalPublication_portalId_fkey" FOREIGN KEY ("portalId") REFERENCES "WorkspacePortal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalPublication" ADD CONSTRAINT "PortalPublication_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRelease" ADD CONSTRAINT "PortalRelease_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "PortalPublication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalReleaseAsset" ADD CONSTRAINT "PortalReleaseAsset_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "PortalRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalReleaseAsset" ADD CONSTRAINT "PortalReleaseAsset_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "StoredFileLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

