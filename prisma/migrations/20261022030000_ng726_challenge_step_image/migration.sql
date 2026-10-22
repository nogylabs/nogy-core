-- NG-726-P14: challenge step images live in StoredFile so an admin can replace the sample GIF.

ALTER TYPE "StoredFileOwnerType" ADD VALUE 'EVENT_CHALLENGE_STEP';
ALTER TYPE "StoredFileKind" ADD VALUE 'CHALLENGE_STEP_IMAGE';
