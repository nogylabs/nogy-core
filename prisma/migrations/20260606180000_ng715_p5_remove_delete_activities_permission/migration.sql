-- NG-715-P5: retire DELETE_ACTIVITIES permission (archive + purge replaces hard delete)

DELETE FROM "WorkspaceRolePermission"
WHERE "permissionId" IN (SELECT "id" FROM "Permission" WHERE "code" = 'DELETE_ACTIVITIES');

DELETE FROM "Permission" WHERE "code" = 'DELETE_ACTIVITIES';
