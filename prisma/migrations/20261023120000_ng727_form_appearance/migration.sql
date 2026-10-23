-- NG-727-P8: form banner color and logo file owner.
ALTER TYPE "StoredFileOwnerType" ADD VALUE 'ACTIVITY_FORM';

ALTER TABLE "ActivityForm" ADD COLUMN "bannerColor" TEXT;
