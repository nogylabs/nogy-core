-- NG-726-P3 shared activity recency. Backfill is approximate for historical generic updates.
CREATE TYPE "ActivityRecencyType" AS ENUM ('CREATED', 'COMMENTED', 'STATUS', 'ASSIGNED', 'PRIORITY', 'UPDATED');

ALTER TABLE "Activity"
  ADD COLUMN "lastActivityAt" TIMESTAMP(3),
  ADD COLUMN "lastActivityType" "ActivityRecencyType";

WITH comment_max AS (
  SELECT "activityId", MAX("createdAt") AS max_at
  FROM "ActivityComment"
  WHERE "deletedAt" IS NULL
  GROUP BY "activityId"
),
event_latest AS (
  SELECT DISTINCT ON ("activityId")
    "activityId",
    "createdAt" AS max_at,
    CASE
      WHEN "type" = 'STATUS_CHANGED' OR "type" = 'COMPLETED_SET' OR "type" = 'COMPLETED_CLEARED' THEN 'STATUS'
      WHEN "type" = 'ASSIGNEE_CHANGED' THEN 'ASSIGNED'
      WHEN "type" = 'FIELD_CHANGED' AND lower(COALESCE("fieldKey", '')) LIKE '%priority%' THEN 'PRIORITY'
      WHEN "type" = 'CREATED' THEN 'CREATED'
      ELSE 'UPDATED'
    END AS kind
  FROM "ActivityEvent"
  WHERE "type" IN ('CREATED', 'STATUS_CHANGED', 'ASSIGNEE_CHANGED', 'FIELD_CHANGED', 'COMPLETED_SET', 'COMPLETED_CLEARED')
  ORDER BY "activityId", "createdAt" DESC
)
UPDATE "Activity" AS activity
SET
  "lastActivityAt" = GREATEST(
    activity."createdAt",
    COALESCE(comment_max.max_at, activity."createdAt"),
    COALESCE(event_latest.max_at, activity."createdAt")
  ),
  "lastActivityType" = (
    CASE
      WHEN comment_max.max_at IS NOT NULL
        AND comment_max.max_at >= activity."createdAt"
        AND comment_max.max_at >= COALESCE(event_latest.max_at, activity."createdAt")
        THEN 'COMMENTED'
      WHEN event_latest.max_at IS NOT NULL
        AND event_latest.max_at >= activity."createdAt"
        THEN event_latest.kind
      ELSE 'CREATED'
    END
  )::"ActivityRecencyType"
FROM "Activity" AS source
LEFT JOIN comment_max ON comment_max."activityId" = source.id
LEFT JOIN event_latest ON event_latest."activityId" = source.id
WHERE activity.id = source.id;

UPDATE "Activity"
SET
  "lastActivityAt" = "updatedAt",
  "lastActivityType" = 'UPDATED'
WHERE "updatedAt" > "lastActivityAt" + INTERVAL '1 second';

UPDATE "Activity"
SET
  "lastActivityAt" = COALESCE("lastActivityAt", "createdAt"),
  "lastActivityType" = COALESCE("lastActivityType", 'CREATED');

ALTER TABLE "Activity"
  ALTER COLUMN "lastActivityAt" SET NOT NULL,
  ALTER COLUMN "lastActivityAt" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "lastActivityType" SET NOT NULL,
  ALTER COLUMN "lastActivityType" SET DEFAULT 'CREATED';

CREATE INDEX "Activity_lastActivityAt_id_idx" ON "Activity"("lastActivityAt", "id");
CREATE INDEX "Activity_workspaceId_lastActivityAt_id_idx" ON "Activity"("workspaceId", "lastActivityAt", "id");
