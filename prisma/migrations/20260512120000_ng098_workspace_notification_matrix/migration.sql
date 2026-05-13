-- NG-098: workspace notification matrix — normalized rules + instance defaults JSON

ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "workspaceNotificationDefaults" JSONB;

ALTER TABLE "NotificationScheme" ADD COLUMN IF NOT EXISTS "usesCustomNotificationMatrix" BOOLEAN NOT NULL DEFAULT false;

-- Replace NotificationRule shape (NG-096 prototype had ruleKey + eventTypes[])
ALTER TABLE "NotificationRule" DROP CONSTRAINT IF EXISTS "NotificationRule_schemeId_fkey";

DROP INDEX IF EXISTS "NotificationRule_schemeId_ruleKey_key";

DROP TABLE IF EXISTS "NotificationRule";

CREATE TABLE "NotificationRule" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "roleKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationRule_schemeId_eventType_roleKey_key" ON "NotificationRule"("schemeId", "eventType", "roleKey");

CREATE INDEX "NotificationRule_schemeId_idx" ON "NotificationRule"("schemeId");

ALTER TABLE "NotificationRule" ADD CONSTRAINT "NotificationRule_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "NotificationScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;
