-- NG-728: instance product name for the shell and transactional email.
ALTER TABLE "InstanceSettings" ADD COLUMN "applicationName" TEXT NOT NULL DEFAULT 'NoGira';
