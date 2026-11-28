-- NGDEV-570-P3: product-managed flag for screen / field scheme catalog rows
ALTER TABLE "Screen" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FieldScheme" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ScreenScheme" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;

UPDATE "FieldScheme" SET "isDefault" = true WHERE "name" IN (
  'DEFAULT: Minimal Field Scheme',
  'DEFAULT: Software Field Scheme',
  'DEFAULT: Service Desk Field Scheme',
  'DEFAULT: Project Field Scheme',
  'DEFAULT: Complete Field Scheme',
  'DEFAULT: Program Type Scheme',
  'DEFAULT: Ops Field Scheme',
  'DEFAULT: BizDev Field Scheme',
  'DEFAULT: Marketing Field Scheme'
);

UPDATE "Screen" SET "isDefault" = true WHERE "name" IN (
  'DEFAULT: Scrum Screen',
  'DEFAULT: Kanban Screen',
  'DEFAULT: Project Management Screen',
  'DEFAULT: Portfolio Screen',
  'DEFAULT: Service Desk Screen',
  'DEFAULT: Program Screen',
  'DEFAULT: Generic Screen',
  'DEFAULT: Software Generic Screen',
  'DEFAULT: Development Generic Screen',
  'DEFAULT: Ops General Screen',
  'DEFAULT: Ops Incident Screen',
  'DEFAULT: BizDev Partner Screen',
  'DEFAULT: BizDev Opportunity Screen',
  'DEFAULT: BizDev General Screen',
  'DEFAULT: Marketing Campaign Screen',
  'DEFAULT: Marketing Event Screen',
  'DEFAULT: Marketing General Screen'
);

UPDATE "ScreenScheme" SET "isDefault" = true WHERE "name" IN (
  'DEFAULT: Development Screen Scheme',
  'DEFAULT: Generic Screen Scheme',
  'DEFAULT: Portfolio Screen Scheme',
  'DEFAULT: Portfolio Full SAFe Screen Scheme',
  'DEFAULT: Portfolio Basic SAFe Screen Scheme',
  'DEFAULT: Waterfall Portfolio Screen Scheme',
  'DEFAULT: Program Screen Scheme',
  'DEFAULT: Project Screen Scheme',
  'DEFAULT: Service Desk Screen Scheme',
  'DEFAULT: Software Screen Scheme',
  'DEFAULT: Ops Screen Scheme',
  'DEFAULT: BizDev Screen Scheme',
  'DEFAULT: Marketing Screen Scheme'
);