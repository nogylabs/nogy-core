ALTER TABLE "PortalRelease" ADD COLUMN "siblingOrder" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "rollbackGeneration" INTEGER;
UPDATE "PortalRelease" r SET "siblingOrder"=w."sortOrder"
 FROM "PortalPublication" p JOIN "WikiPage" w ON w.id=p."pageId"
 WHERE r."publicationId"=p.id;
