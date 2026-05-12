-- NG-111: per-user account enabled (admin toggle; login + JWT middleware gate)
ALTER TABLE "User" ADD COLUMN "isAccountEnabled" BOOLEAN NOT NULL DEFAULT true;
