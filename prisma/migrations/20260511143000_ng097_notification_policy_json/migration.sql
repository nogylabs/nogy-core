-- NG-097: instance notification policy (versioned JSON on InstanceSettings)

ALTER TABLE "InstanceSettings" ADD COLUMN IF NOT EXISTS "notificationPolicy" JSONB;
