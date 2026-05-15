-- AlterTable: NG-098 Phase 1 — global entry on flow node versions
ALTER TABLE "ActivityFlowNodeVersion" ADD COLUMN "isGlobalEntry" BOOLEAN NOT NULL DEFAULT false;

-- Solid edges only (UI + persisted style)
UPDATE "ActivityFlowTransitionVersion" SET "style" = 'SOLID' WHERE "style" = 'DASHED';

ALTER TABLE "ActivityFlowTransitionVersion" ALTER COLUMN "style" SET DEFAULT 'SOLID';
