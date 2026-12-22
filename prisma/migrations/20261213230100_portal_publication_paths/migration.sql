-- CreateTable
CREATE TABLE "PortalPublicationPath" (
    "portalId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "publicationId" TEXT NOT NULL,

    CONSTRAINT "PortalPublicationPath_pkey" PRIMARY KEY ("portalId","slug")
);

-- CreateIndex
CREATE INDEX "PortalPublicationPath_publicationId_idx" ON "PortalPublicationPath"("publicationId");

-- AddForeignKey
ALTER TABLE "PortalPublicationPath" ADD CONSTRAINT "PortalPublicationPath_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "PortalPublication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reserve current paths for installations that already have portal publications.
INSERT INTO "PortalPublicationPath" ("portalId", "slug", "publicationId")
SELECT "portalId", "slug", "id" FROM "PortalPublication";
