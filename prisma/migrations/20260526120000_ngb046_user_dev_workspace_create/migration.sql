-- NGB-046: instance toggle for logged-in USER Development workspace creation
ALTER TABLE "InstanceSettings" ADD COLUMN "allowLoggedInUserDevelopmentWorkspaceCreate" BOOLEAN NOT NULL DEFAULT true;
