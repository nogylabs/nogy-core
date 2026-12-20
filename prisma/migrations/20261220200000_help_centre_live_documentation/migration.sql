BEGIN;
ALTER TABLE "PortalPublication" ADD COLUMN "publishedAt" TIMESTAMP(3);
UPDATE "WorkspacePortal" SET "portalAccess" =
  (CASE WHEN mode='PUBLIC' THEN 'PUBLIC' ELSE 'RESTRICTED' END)::"HelpCentrePortalAccess"
  WHERE type='DOCUMENTATION';

-- Keep URLs reserved. Only carry over plain, identical, reviewed public content.
UPDATE "PortalPublication" p SET "publishedAt"=r."releasedAt"
FROM "PortalRelease" r, "WikiPage" w, "WorkspacePortal" s, "WikiSpace" ws
WHERE s.type='DOCUMENTATION' AND s.mode='PUBLIC' AND s.id=p."portalId"
  AND s."archivedAt" IS NULL AND w.id=p."pageId" AND w."archivedAt" IS NULL
  AND ws.id=w."wikiSpaceId" AND ws."workspaceId"=s."workspaceId" AND ws."deletedAt" IS NULL
  AND r."publicationId"=p.id AND r.generation=p."currentGeneration"
  AND w."versionNumber"=r."versionNumber" AND w.title=r.title
  AND w."contentMarkdown"=r."safeText" AND r."approvedAssetCount"=0
  AND w."contentMarkdown" !~ '(attachments/|\{\{|<|!\[)';
UPDATE "PortalPublication" p SET "currentGeneration"=NULL
FROM "WorkspacePortal" s WHERE s.id=p."portalId" AND s.type='DOCUMENTATION';
DELETE FROM "PortalRelease" r USING "PortalPublication" p,"WorkspacePortal" s
WHERE r."publicationId"=p.id AND p."portalId"=s.id AND s.type='DOCUMENTATION';
DELETE FROM "PortalGrant" g USING "WorkspacePortal" s
WHERE g."portalId"=s.id AND g.kind='READER' AND s.type='DOCUMENTATION';
COMMIT;
