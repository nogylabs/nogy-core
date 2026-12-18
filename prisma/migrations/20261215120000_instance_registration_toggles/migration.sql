BEGIN;
ALTER TABLE "InstanceSettings"
  ADD COLUMN "userSelfRegistrationEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "customerSelfRegistrationEnabled" BOOLEAN NOT NULL DEFAULT false;
UPDATE "InstanceSettings" SET
  "userSelfRegistrationEnabled" = "smtpEnabled" AND "selfRegistrationEnabled" AND "registerAsUser",
  "customerSelfRegistrationEnabled" = "smtpEnabled" AND "selfRegistrationEnabled" AND NOT "registerAsUser";
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "InstanceSettings" WHERE ("userSelfRegistrationEnabled" OR "customerSelfRegistrationEnabled") IS DISTINCT FROM ("selfRegistrationEnabled" AND "smtpEnabled")) THEN
    RAISE EXCEPTION 'Registration migration failed validation';
  END IF;
END $$;
ALTER TABLE "InstanceSettings" DROP COLUMN "registerAsUser", DROP COLUMN "selfRegistrationEnabled";
COMMIT;
