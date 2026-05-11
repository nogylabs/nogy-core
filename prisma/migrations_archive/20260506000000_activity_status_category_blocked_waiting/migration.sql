-- Add two operational categories (MVP0): BLOCKED and WAITING.
-- Keep existing values (TODO, IN_PROGRESS, DONE) for backwards compatibility.
ALTER TYPE "ActivityStatusCategory" ADD VALUE IF NOT EXISTS 'BLOCKED';
ALTER TYPE "ActivityStatusCategory" ADD VALUE IF NOT EXISTS 'WAITING';

