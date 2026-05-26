-- NG-402-P3: portfolioTemplate on Workspace + activity type MILESTONE → PHASE (catalogue row only)

CREATE TYPE "PortfolioTemplate" AS ENUM ('SAFE_FULL', 'SAFE_BASIC', 'WATERFALL');

ALTER TABLE "Workspace" ADD COLUMN "portfolioTemplate" "PortfolioTemplate";

CREATE INDEX "Workspace_portfolioTemplate_idx" ON "Workspace"("portfolioTemplate");

UPDATE "ActivityType"
SET "key" = 'PHASE', "name" = 'Phase', "description" = 'Project phase'
WHERE "key" = 'MILESTONE';
